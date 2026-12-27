import path from 'node:path';
import { type Express } from 'express';
import multer from 'multer';
import type { AppDatabase, DbClient } from './db.ts';
import { writeAuditLog } from './db.ts';
import { asyncRoute, createAuthMiddleware, requireRole } from './auth.ts';
import { extractQuestionsFromBuffer, validateUploadFile } from './docParser.ts';
import type { ChallengeCategory, Difficulty } from '../../frontend/src/shared/types.ts';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const requireAdmin = requireRole(['admin']);

type MaterialRow = Record<string, unknown> & {
  id: number;
  academic_year_id: number;
  unit_id: number | null;
  semester: string | null;
  topic: string;
  title: string;
  summary: string;
  content: string;
  source_filename: string;
  file_type: string;
  status: 'draft' | 'published';
  academic_year_name?: string;
  unit_name?: string | null;
};

function mapMaterial(row: MaterialRow) {
  return {
    id: Number(row.id),
    academicYearId: Number(row.academic_year_id),
    academicYearName: String(row.academic_year_name ?? ''),
    unitId: row.unit_id == null ? null : Number(row.unit_id),
    unitName: row.unit_name == null ? null : String(row.unit_name),
    semester: row.semester == null ? null : String(row.semester),
    topic: String(row.topic),
    title: String(row.title),
    summary: String(row.summary),
    content: String(row.content),
    sourceFilename: String(row.source_filename),
    fileType: String(row.file_type),
    status: row.status,
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  };
}

function nullablePositiveInteger(value: unknown): number | null | undefined {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function isQuestionDifficulty(value: unknown): value is Exclude<Difficulty, 'mixed'> {
  return value === 'easy' || value === 'medium' || value === 'difficult';
}

async function validMaterialClassification(
  db: DbClient,
  yearId: number,
  unitId: number | null
): Promise<boolean> {
  if (!(await db.queryOne('SELECT id FROM academic_years WHERE id = $1', [yearId]))) return false;
  if (unitId == null) return true;
  return Boolean(
    await db.queryOne(
      'SELECT id FROM physics_units WHERE id = $1 AND academic_year_id = $2',
      [unitId, yearId]
    )
  );
}

export function registerStudyMaterialRoutes(
  app: Express,
  db: AppDatabase,
  requireAuth: ReturnType<typeof createAuthMiddleware>
): void {
  const materialSelect = `
    SELECT sm.*, ay.name AS academic_year_name, pu.name AS unit_name
    FROM study_materials sm
    JOIN academic_years ay ON ay.id = sm.academic_year_id
    LEFT JOIN physics_units pu ON pu.id = sm.unit_id`;

  app.get(
    '/api/admin/study-materials',
    requireAuth,
    requireAdmin,
    asyncRoute(async (req, res) => {
      const status = String(req.query.status ?? '');
      if (status && !['draft', 'published'].includes(status)) {
        res.status(400).json({ error: 'Unsupported study material status.' });
        return;
      }
      const rows = status
        ? await db.query<MaterialRow>(
            `${materialSelect} WHERE sm.status = $1 ORDER BY sm.updated_at DESC, sm.id DESC`,
            [status]
          )
        : await db.query<MaterialRow>(`${materialSelect} ORDER BY sm.updated_at DESC, sm.id DESC`);
      res.json({ materials: rows.map(mapMaterial) });
    })
  );

  app.post(
    '/api/admin/study-materials/upload',
    requireAuth,
    requireAdmin,
    upload.single('file'),
    asyncRoute(async (req, res) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Choose a PDF, DOCX, spreadsheet, CSV, or text file to upload.' });
        return;
      }
      const validation = validateUploadFile(file.originalname, file.size);
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const body = req.body as Record<string, unknown>;
      const academicYearId = Number(body.academicYearId);
      const unitId = nullablePositiveInteger(body.unitId);
      const semester = typeof body.semester === 'string' ? body.semester.trim() || null : null;
      const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const summary = typeof body.summary === 'string' ? body.summary.trim() : '';
      if (
        !Number.isInteger(academicYearId) ||
        academicYearId <= 0 ||
        unitId === undefined ||
        !(await validMaterialClassification(db, academicYearId, unitId)) ||
        !topic ||
        topic.length > 120 ||
        !title ||
        title.length > 180 ||
        summary.length > 500 ||
        (semester !== null && semester.length > 80)
      ) {
        res.status(400).json({ error: 'Enter a valid academic year, topic, title, and optional classification.' });
        return;
      }

      let extracted: Awaited<ReturnType<typeof extractQuestionsFromBuffer>>;
      try {
        extracted = await extractQuestionsFromBuffer({
          buffer: file.buffer,
          filename: file.originalname,
          category: 'physics_quiz',
          difficulty: 'medium',
        });
      } catch (error) {
        res.status(422).json({
          error: error instanceof Error ? `Document could not be read: ${error.message}` : 'Document could not be read.',
        });
        return;
      }
      const content = extracted.extractedText.trim();
      if (!content) {
        res.status(422).json({
          error: extracted.ocrNote || 'No readable text was found in the document.',
        });
        return;
      }
      if (content.length > 150_000) {
        res.status(413).json({ error: 'Extracted text exceeds the 150,000-character limit.' });
        return;
      }

      const filename = path.basename(file.originalname).replace(/[^\w .()-]/g, '_').slice(0, 180);
      const id = await db.insertReturningId(
        `INSERT INTO study_materials (
           academic_year_id, unit_id, semester, topic, title, summary, content,
           source_filename, file_type, status, uploaded_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'draft', $10)
         RETURNING id`,
        [
          academicYearId,
          unitId,
          semester,
          topic,
          title,
          summary,
          content,
          filename,
          validation.ext.slice(1),
          req.authUser!.id,
        ]
      );
      await writeAuditLog(db, {
        userId: req.authUser!.id,
        action: 'STUDY_MATERIAL_UPLOADED',
        entityType: 'study_material',
        entityId: id,
        details: `Uploaded ${filename} for ${topic}`,
        ipAddress: req.ip,
      });
      const row = await db.queryOne<MaterialRow>(`${materialSelect} WHERE sm.id = $1`, [id]);
      res.status(201).json({ material: mapMaterial(row!), ocrNote: extracted.ocrNote ?? null });
    })
  );

  app.put(
    '/api/admin/study-materials/:id',
    requireAuth,
    requireAdmin,
    asyncRoute(async (req, res) => {
      const id = Number(req.params.id);
      const existing = await db.queryOne('SELECT id FROM study_materials WHERE id = $1', [id]);
      if (!existing) {
        res.status(404).json({ error: 'Study material not found.' });
        return;
      }
      const body = req.body as Record<string, unknown>;
      const academicYearId = Number(body.academicYearId);
      const unitId = nullablePositiveInteger(body.unitId);
      const semester = typeof body.semester === 'string' ? body.semester.trim() || null : null;
      const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const summary = typeof body.summary === 'string' ? body.summary.trim() : '';
      const content = typeof body.content === 'string' ? body.content.trim() : '';
      if (
        !Number.isInteger(academicYearId) ||
        academicYearId <= 0 ||
        unitId === undefined ||
        !(await validMaterialClassification(db, academicYearId, unitId)) ||
        !topic ||
        topic.length > 120 ||
        !title ||
        title.length > 180 ||
        summary.length > 500 ||
        !content ||
        content.length > 150_000 ||
        (semester !== null && semester.length > 80)
      ) {
        res.status(400).json({ error: 'Material content or classification is invalid.' });
        return;
      }
      await db.execute(
        `UPDATE study_materials
         SET academic_year_id = $1, unit_id = $2, semester = $3, topic = $4, title = $5, summary = $6,
             content = $7, status = 'draft', reviewed_by = NULL, reviewed_at = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $8`,
        [academicYearId, unitId, semester, topic, title, summary, content, id]
      );
      await writeAuditLog(db, {
        userId: req.authUser!.id,
        action: 'STUDY_MATERIAL_EDITED',
        entityType: 'study_material',
        entityId: id,
        details: `Edited ${title}; returned to draft for review`,
        ipAddress: req.ip,
      });
      const row = await db.queryOne<MaterialRow>(`${materialSelect} WHERE sm.id = $1`, [id]);
      res.json({ material: mapMaterial(row!) });
    })
  );

  app.post(
    '/api/admin/study-materials/:id/publish',
    requireAuth,
    requireAdmin,
    asyncRoute(async (req, res) => {
      const id = Number(req.params.id);
      const row = await db.queryOne<{ title: string; status: string }>(
        'SELECT title, status FROM study_materials WHERE id = $1',
        [id]
      );
      if (!row) {
        res.status(404).json({ error: 'Study material not found.' });
        return;
      }
      await db.execute(
        `UPDATE study_materials
         SET status = 'published', reviewed_by = $1, reviewed_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [req.authUser!.id, id]
      );
      await writeAuditLog(db, {
        userId: req.authUser!.id,
        action: 'STUDY_MATERIAL_PUBLISHED',
        entityType: 'study_material',
        entityId: id,
        details: `Published ${row.title}`,
        ipAddress: req.ip,
      });
      res.json({ ok: true });
    })
  );

  app.delete(
    '/api/admin/study-materials/:id',
    requireAuth,
    requireAdmin,
    asyncRoute(async (req, res) => {
      const id = Number(req.params.id);
      const row = await db.queryOne<{ title: string }>(
        'SELECT title FROM study_materials WHERE id = $1',
        [id]
      );
      if (!row) {
        res.status(404).json({ error: 'Study material not found.' });
        return;
      }
      await db.execute('DELETE FROM study_materials WHERE id = $1', [id]);
      await writeAuditLog(db, {
        userId: req.authUser!.id,
        action: 'STUDY_MATERIAL_DELETED',
        entityType: 'study_material',
        entityId: id,
        details: `Removed ${row.title}`,
        ipAddress: req.ip,
      });
      res.json({ ok: true });
    })
  );

  const questionDraftSelect = `
    SELECT qd.*, ay.name AS academic_year_name, pu.name AS unit_name
    FROM question_import_drafts qd
    JOIN academic_years ay ON ay.id = qd.academic_year_id
    LEFT JOIN physics_units pu ON pu.id = qd.unit_id`;

  app.get(
    '/api/admin/question-import-drafts',
    requireAuth,
    requireAdmin,
    asyncRoute(async (req, res) => {
      const status = String(req.query.status ?? 'draft');
      if (!['draft', 'published', 'rejected'].includes(status)) {
        res.status(400).json({ error: 'Unsupported imported question status.' });
        return;
      }
      const rows = await db.query<Record<string, unknown>>(
        `${questionDraftSelect} WHERE qd.status = $1 ORDER BY qd.created_at, qd.id`,
        [status]
      );
      res.json({
        drafts: rows.map((row) => ({
          id: Number(row.id),
          academicYearId: Number(row.academic_year_id),
          academicYearName: String(row.academic_year_name),
          unitId: row.unit_id == null ? null : Number(row.unit_id),
          semester: row.semester == null ? null : String(row.semester),
          topic: String(row.topic),
          category: row.category as ChallengeCategory,
          difficulty: row.difficulty == null ? null : (row.difficulty as Exclude<Difficulty, 'mixed'>),
          prompt: String(row.prompt),
          options: JSON.parse(String(row.options_json)) as string[],
          correctAnswer: row.correct_answer == null ? null : String(row.correct_answer),
          explanation: row.explanation == null ? null : String(row.explanation),
          sourceFilename: String(row.source_filename),
          status: String(row.status),
          unitName: row.unit_name == null ? null : String(row.unit_name),
        })),
      });
    })
  );

  app.put(
    '/api/admin/question-import-drafts/:id',
    requireAuth,
    requireAdmin,
    asyncRoute(async (req, res) => {
      const id = Number(req.params.id);
      const draft = await db.queryOne<Record<string, unknown>>(
        `SELECT * FROM question_import_drafts WHERE id = $1 AND status = 'draft'`,
        [id]
      );
      if (!draft) {
        res.status(404).json({ error: 'Question import draft not found.' });
        return;
      }
      const body = req.body as Record<string, unknown>;
      const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      const options = Array.isArray(body.options)
        ? body.options
            .filter((option): option is string => typeof option === 'string')
            .map((option) => option.trim())
        : [];
      const unitId = nullablePositiveInteger(body.unitId);
      const semester = typeof body.semester === 'string' ? body.semester.trim() || null : null;
      const difficulty =
        body.difficulty === '' || body.difficulty == null
          ? null
          : isQuestionDifficulty(body.difficulty)
            ? body.difficulty
            : undefined;
      const correctAnswer =
        typeof body.correctAnswer === 'string' && body.correctAnswer.trim()
          ? body.correctAnswer.trim()
          : null;
      const explanation =
        typeof body.explanation === 'string' && body.explanation.trim()
          ? body.explanation.trim()
          : null;
      const expectedOptionCount = draft.category === 'true_false' ? 2 : 4;
      if (
        !topic ||
        topic.length > 120 ||
        !prompt ||
        prompt.length > 1000 ||
        options.length !== expectedOptionCount ||
        options.some((option) => !option || option.length > 300) ||
        new Set(options).size !== options.length ||
        unitId === undefined ||
        !(await validMaterialClassification(db, Number(draft.academic_year_id), unitId)) ||
        (semester !== null && semester.length > 80) ||
        difficulty === undefined ||
        (correctAnswer !== null && !options.includes(correctAnswer)) ||
        (explanation !== null && explanation.length > 2000)
      ) {
        res.status(400).json({ error: 'Review fields are invalid; preserve the required answer options.' });
        return;
      }
      await db.execute(
        `UPDATE question_import_drafts
         SET unit_id = $1, semester = $2, topic = $3, difficulty = $4, prompt = $5, options_json = $6,
             correct_answer = $7, explanation = $8, reviewed_by = $9, reviewed_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $10 AND status = 'draft'`,
        [
          unitId,
          semester,
          topic,
          difficulty,
          prompt,
          JSON.stringify(options),
          correctAnswer,
          explanation,
          req.authUser!.id,
          id,
        ]
      );
      await writeAuditLog(db, {
        userId: req.authUser!.id,
        action: 'QUESTION_IMPORT_DRAFT_REVIEWED',
        entityType: 'question_import_draft',
        entityId: id,
        details: `Reviewed imported question: ${prompt}`,
        ipAddress: req.ip,
      });
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/admin/question-import-drafts/:id/publish',
    requireAuth,
    requireAdmin,
    asyncRoute(async (req, res) => {
      const id = Number(req.params.id);
      const draft = await db.queryOne<Record<string, unknown>>(
        `SELECT * FROM question_import_drafts WHERE id = $1 AND status = 'draft'`,
        [id]
      );
      if (!draft) {
        res.status(404).json({ error: 'Question import draft not found.' });
        return;
      }
      const options = JSON.parse(String(draft.options_json)) as string[];
      const answer = typeof draft.correct_answer === 'string' ? draft.correct_answer : '';
      const explanation = typeof draft.explanation === 'string' ? draft.explanation.trim() : '';
      if (draft.unit_id == null) {
        res.status(400).json({
          error: 'Assign a UG unit and difficulty, then verify the answer and provide its explanation before publishing.',
        });
        return;
      }
      const unitId = Number(draft.unit_id);
      const difficulty = isQuestionDifficulty(draft.difficulty) ? draft.difficulty : null;
      const category =
        draft.category === 'true_false' || draft.category === 'physics_quiz' ? draft.category : null;
      if (
        !(await validMaterialClassification(db, Number(draft.academic_year_id), unitId)) ||
        !difficulty ||
        !category ||
        !answer ||
        !options.includes(answer) ||
        !explanation
      ) {
        res.status(400).json({
          error: 'Assign a UG unit and difficulty, then verify the answer and provide its explanation before publishing.',
        });
        return;
      }

      const questionId = await db.transaction(async (tx) => {
        const insertedId = await tx.insertReturningId(
          `INSERT INTO questions (
             academic_year_id, unit_id, category, difficulty, subtype, prompt,
             correct_answer, options_json, explanation, status, created_by, approved_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'published', $10, $11)
           RETURNING id`,
          [
            Number(draft.academic_year_id),
            unitId,
            category,
            difficulty,
            String(draft.topic),
            String(draft.prompt),
            answer,
            JSON.stringify(options),
            explanation,
            req.authUser!.id,
            req.authUser!.id,
          ]
        );
        await tx.execute(
          `UPDATE question_import_drafts
           SET status = 'published', published_question_id = $1, reviewed_by = $2,
               reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
           WHERE id = $3 AND status = 'draft'`,
          [insertedId, req.authUser!.id, id]
        );
        await writeAuditLog(tx, {
          userId: req.authUser!.id,
          action: 'QUESTION_IMPORT_PUBLISHED',
          entityType: 'question_import_draft',
          entityId: id,
          details: `Published imported question as question ${insertedId}`,
          ipAddress: req.ip,
        });
        return insertedId;
      });
      res.json({ ok: true, questionId });
    })
  );

  app.post(
    '/api/admin/question-import-drafts/:id/reject',
    requireAuth,
    requireAdmin,
    asyncRoute(async (req, res) => {
      const id = Number(req.params.id);
      const result = await db.execute(
        `UPDATE question_import_drafts
         SET status = 'rejected', reviewed_by = $1, reviewed_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND status = 'draft'`,
        [req.authUser!.id, id]
      );
      if (!result.rowCount) {
        res.status(404).json({ error: 'Question import draft not found.' });
        return;
      }
      await writeAuditLog(db, {
        userId: req.authUser!.id,
        action: 'QUESTION_IMPORT_REJECTED',
        entityType: 'question_import_draft',
        entityId: id,
        details: 'Rejected imported question draft',
        ipAddress: req.ip,
      });
      res.json({ ok: true });
    })
  );
}
