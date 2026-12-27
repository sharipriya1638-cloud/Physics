import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import type { AddressInfo } from 'node:net';
import type { AuthenticatedRequest } from './auth.ts';
import { createAuthMiddleware } from './auth.ts';
import { registerStudyMaterialRoutes } from './studyMaterialRoutes.ts';
import { createTestDb } from './testDb.ts';
import type { AuthUser } from '../../frontend/src/shared/types.ts';

test('study material upload requires admin review and imported questions require explicit verification', async (t) => {
  const db = new DatabaseSync(':memory:');
  const appDb = createTestDb(db);
  db.exec(`
    CREATE TABLE academic_years (id INTEGER PRIMARY KEY, code TEXT NOT NULL, name TEXT NOT NULL);
    CREATE TABLE physics_units (id INTEGER PRIMARY KEY, academic_year_id INTEGER NOT NULL, name TEXT NOT NULL);
    CREATE TABLE study_materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL,
      unit_id INTEGER,
      semester TEXT,
      topic TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      source_filename TEXT NOT NULL DEFAULT '',
      file_type TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      uploaded_by INTEGER,
      reviewed_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_at TEXT
    );
    CREATE TABLE question_import_drafts (
      id INTEGER PRIMARY KEY,
      academic_year_id INTEGER NOT NULL,
      unit_id INTEGER,
      semester TEXT,
      topic TEXT NOT NULL,
      category TEXT NOT NULL,
      difficulty TEXT,
      prompt TEXT NOT NULL,
      options_json TEXT NOT NULL,
      correct_answer TEXT,
      explanation TEXT,
      source_filename TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      published_question_id INTEGER,
      uploaded_by INTEGER,
      reviewed_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_at TEXT
    );
    CREATE TABLE questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL,
      unit_id INTEGER NOT NULL,
      category TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      subtype TEXT,
      prompt TEXT NOT NULL,
      correct_answer TEXT NOT NULL,
      options_json TEXT NOT NULL,
      explanation TEXT NOT NULL,
      status TEXT NOT NULL,
      created_by INTEGER,
      approved_by INTEGER
    );
    CREATE TABLE audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  db.prepare('INSERT INTO academic_years (id, code, name) VALUES (1, ?, ?), (2, ?, ?)').run(
    'UG1',
    'UG First Year',
    'UG2',
    'UG Second Year'
  );
  db.prepare('INSERT INTO physics_units (id, academic_year_id, name) VALUES (10, 1, ?)').run('Acoustics');
  db.prepare(
    `INSERT INTO question_import_drafts (
      id, academic_year_id, topic, category, prompt, options_json, source_filename
    ) VALUES (1, 1, 'Rainbow and Dispersion of Light', 'true_false', ?, ?, 'Sound.docx')`
  ).run('A rainbow is formed when the air is completely dry.', JSON.stringify(['True', 'False']));

  const admin: AuthUser = {
    id: 1,
    userCode: 'ADMIN001',
    name: 'Admin',
    email: 'admin@example.test',
    role: 'admin',
    mustChangePassword: false,
  };
  const requireAuth: ReturnType<typeof createAuthMiddleware> = async (req, res, next) => {
    if (req.headers.authorization !== 'Bearer test-admin') {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    (req as AuthenticatedRequest).authUser = admin;
    next();
  };
  const app = express();
  app.use(express.json());
  registerStudyMaterialRoutes(app, appDb, requireAuth);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
    db.close();
  });
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const unauthorized = await fetch(`${baseUrl}/api/admin/study-materials`);
  assert.equal(unauthorized.status, 401);

  const form = new FormData();
  form.append('file', new Blob(['Sound study material content'], { type: 'text/plain' }), 'sound.txt');
  form.append('academicYearId', '1');
  form.append('topic', 'Sound');
  form.append('title', 'Sound notes');
  const uploadResponse = await fetch(`${baseUrl}/api/admin/study-materials/upload`, {
    method: 'POST',
    headers: { Authorization: 'Bearer test-admin' },
    body: form,
  });
  assert.equal(uploadResponse.status, 201);
  const uploaded = (await uploadResponse.json()) as {
    material: { id: number; status: string; unitId: number | null; semester: string | null; content: string };
  };
  assert.equal(uploaded.material.status, 'draft');
  assert.equal(uploaded.material.unitId, null);
  assert.equal(uploaded.material.semester, null);
  assert.equal(uploaded.material.content, 'Sound study material content');

  const publishMaterial = await fetch(`${baseUrl}/api/admin/study-materials/${uploaded.material.id}/publish`, {
    method: 'POST',
    headers: { Authorization: 'Bearer test-admin' },
  });
  assert.equal(publishMaterial.status, 200);
  assert.equal(
    db.prepare('SELECT status FROM study_materials WHERE id = ?').get(uploaded.material.id)?.status,
    'published'
  );

  const removeMaterial = await fetch(`${baseUrl}/api/admin/study-materials/${uploaded.material.id}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer test-admin' },
  });
  assert.equal(removeMaterial.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM study_materials').get()?.count, 0);

  const firstPublish = await fetch(`${baseUrl}/api/admin/question-import-drafts/1/publish`, {
    method: 'POST',
    headers: { Authorization: 'Bearer test-admin' },
  });
  assert.equal(firstPublish.status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM questions').get()?.count, 0);

  const saveDraft = await fetch(`${baseUrl}/api/admin/question-import-drafts/1`, {
    method: 'PUT',
    headers: { Authorization: 'Bearer test-admin', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      topic: 'Rainbow and Dispersion of Light',
      prompt: 'A rainbow is formed when the air is completely dry.',
      options: ['True', 'False'],
      unitId: 10,
      semester: null,
      difficulty: 'easy',
      correctAnswer: 'False',
      explanation: 'A rainbow forms when sunlight interacts with water droplets in the atmosphere.',
    }),
  });
  assert.equal(saveDraft.status, 200);

  const publishQuestion = await fetch(`${baseUrl}/api/admin/question-import-drafts/1/publish`, {
    method: 'POST',
    headers: { Authorization: 'Bearer test-admin' },
  });
  assert.equal(publishQuestion.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM questions').get()?.count, 1);
  assert.equal(db.prepare('SELECT status FROM question_import_drafts WHERE id = 1').get()?.status, 'published');
});
