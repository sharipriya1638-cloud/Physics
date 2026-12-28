import crypto from 'node:crypto';
import express, { type Express, type Response } from 'express';
import multer from 'multer';
import path from 'node:path';
import * as XLSX from '@e965/xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  asyncRoute,
  checkLoginRateLimit,
  clearLoginAttempts,
  createAuthMiddleware,
  hashPassword,
  recordFailedLogin,
  requireRole,
  signAuthToken,
  type AuthenticatedRequest,
  verifyPassword,
} from './auth.ts';
import {
  getAuthUserById,
  isUniqueConstraintError,
  writeAuditLog,
  type AppDatabase,
  type DbClient,
  type SqlParam,
} from './db.ts';
import { extractQuestionsFromBuffer, validateUploadFile } from './docParser.ts';
import { ensureTodayDailyChallenges } from './seed.ts';
import { authenticateAdminWithSupabase } from './supabaseAuth.ts';
import { registerAiAdminRoutes } from './aiRoutes.ts';
import { registerStudyMaterialRoutes } from './studyMaterialRoutes.ts';
import {
  ALLOWED_QUESTION_COUNTS,
  calculateTimedChallengeScore,
  COINS_PER_CORRECT_ANSWER,
  computeUpdatedStreak,
  evaluateChallengeAnswer,
  evaluateNumericalAnswer,
  getKolkataDateKey,
  getKolkataMonthKey,
  getKolkataWeekStartKey,
  getTimedAnswerPoints,
  NUMERICAL_HINT_COST,
  isValidAdminManagedUserId,
  isValidCollegeUserId,
  isValidDobFormat,
  NUMERICAL_CHALLENGE_TIMER_OPTIONS,
  shuffleArray,
} from '../../frontend/src/shared/physicsRules.ts';
import type {
  AuthUser,
  ChallengeCategory,
  ChallengeQuestionClient,
  Difficulty,
  LeaderboardEntry,
  ParsedDocumentQuestion,
  StudentReportRow,
} from '../../frontend/src/shared/types.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});
const questionDiagramDirectory = path.resolve(process.cwd(), 'backend', 'data', 'question-diagrams');

async function getSystemChallengeSettings(db: DbClient) {
  const row = await db.queryOne<{ value_json: string }>(
    `SELECT value_json FROM system_settings WHERE key = 'challenge_defaults'`
  );
  if (row) {
    try {
      return JSON.parse(row.value_json);
    } catch {
      // fallback below
    }
  }
  return {
    allowedCounts: [10, 15, 20, 25, 50],
    minTimerSeconds: 10,
    maxTimerSeconds: 50,
    defaultTimerSeconds: 15,
    warningSeconds: 5,
    maxScore: 1000,
    baseMaxScore: 950,
    finalSecondBonus: 50,
    correctPoints: 1000,
    wrongPoints: 0,
    unansweredPoints: 0,
    timezone: 'Asia/Kolkata',
  };
}

export function registerRoutes(app: Express, db: AppDatabase): void {
  app.use((req, _res, next) => {
    if (req.url === '/api/v1' || req.url.startsWith('/api/v1/')) {
      req.url = '/api' + req.url.slice('/api/v1'.length);
    }
    next();
  });

  const requireAuth = createAuthMiddleware((id) => getAuthUserById(db, id));
  registerAiAdminRoutes(app, db, requireAuth);
  registerStudyMaterialRoutes(app, db, requireAuth);

  // ==================== AUTHENTICATION ====================
  app.get(
    '/api/auth/admin-status',
    asyncRoute(async (_req, res) => {
      const envConfigured = Boolean(process.env.ADMIN_DEFAULT_PASSCODE?.trim());
      const adminRow = await db.queryOne<{ password_hash: string }>(
        `SELECT password_hash FROM users WHERE role = 'admin' LIMIT 1`
      );
      const claimed = Boolean(adminRow && (envConfigured || adminRow.password_hash));
      res.json({ claimed, envConfigured, adminExists: Boolean(adminRow) });
    })
  );

  app.post(
    '/api/auth/claim-admin',
    asyncRoute(async (req, res) => {
      const { userCode, password, setupKey, name, email } = req.body as {
        userCode?: string;
        password?: string;
        setupKey?: string;
        name?: string;
        email?: string;
      };
      const envPass = process.env.ADMIN_DEFAULT_PASSCODE?.trim();
      if (!password || password.trim().length < 8) {
        res.status(400).json({ error: 'Administrator password must be at least 8 characters.' });
        return;
      }
      const adminRow = await db.queryOne<{ id: number; user_code: string; password_hash: string }>(
        `SELECT id, user_code, password_hash FROM users WHERE role = 'admin' LIMIT 1`
      );

      if (!adminRow) {
        if (!envPass) {
          res.status(503).json({
            error: 'Set ADMIN_DEFAULT_PASSCODE before initializing the first administrator.',
          });
          return;
        }
        const setupRateKey = `${req.ip}:admin-setup`;
        const setupLimit = checkLoginRateLimit(setupRateKey);
        if (!setupLimit.allowed) {
          res.status(429).json({
            error: `Too many setup attempts. Try again in ${setupLimit.retryAfterSeconds}s.`,
          });
          return;
        }
        const providedKey = Buffer.from((setupKey ?? '').trim());
        const expectedKey = Buffer.from(envPass);
        if (
          providedKey.length !== expectedKey.length ||
          !crypto.timingSafeEqual(providedKey, expectedKey)
        ) {
          recordFailedLogin(setupRateKey);
          res.status(403).json({ error: 'Invalid administrator setup passcode.' });
          return;
        }
        const adminName = (name ?? '').trim();
        const adminEmail = (email ?? '').trim().toLowerCase();
        if (!adminName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
          res.status(400).json({ error: 'A valid administrator name and email are required.' });
          return;
        }

        const user = await db.transaction(async (tx) => {
          const existingAdmin = await tx.queryOne(
            `SELECT id FROM users WHERE role = 'admin' LIMIT 1`
          );
          if (existingAdmin) return null;
          const userId = await tx.insertReturningId(
            `INSERT INTO users (user_code, name, email, role, password_hash, must_change_password, is_active)
             VALUES ('ADMIN001', $1, $2, 'admin', $3, 0, 1)
             RETURNING id`,
            [adminName, adminEmail, hashPassword(password.trim())]
          );
          const created = (await getAuthUserById(tx, userId))!;
          await writeAuditLog(tx, {
            userId: created.id,
            action: 'ADMIN_INITIALIZED',
            entityType: 'user',
            entityId: created.id,
            details: 'First administrator initialized after database reset',
            ipAddress: req.ip,
          });
          return created;
        });

        if (!user) {
          res.status(409).json({ error: 'Administrator setup has already been completed.' });
          return;
        }
        clearLoginAttempts(setupRateKey);
        const token = signAuthToken({ id: user.id, role: user.role, userCode: user.userCode });
        res.json({ token, user });
        return;
      }

      if (envPass) {
        res.status(400).json({ error: 'Administrator passcode is managed by environment secrets.' });
        return;
      }
      if (adminRow.password_hash) {
        res.status(409).json({ error: 'Administrator password has already been claimed.' });
        return;
      }
      if (userCode && userCode.trim().toUpperCase() !== adminRow.user_code.toUpperCase()) {
        res.status(400).json({ error: `Admin User ID must be ${adminRow.user_code}.` });
        return;
      }

      const hashed = hashPassword(password.trim());
      await db.execute(
        `UPDATE users SET password_hash = $1, last_login_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND password_hash = ''`,
        [hashed, adminRow.id]
      );

      const user = (await getAuthUserById(db, adminRow.id))!;
      await writeAuditLog(db, {
        userId: user.id,
        action: 'ADMIN_CLAIMED',
        entityType: 'user',
        entityId: user.id,
        details: 'First-run administrator password claimed',
        ipAddress: req.ip,
      });
      const token = signAuthToken({ id: user.id, role: user.role, userCode: user.userCode });
      res.json({ token, user });
    })
  );

  app.post(
    '/api/auth/login',
    asyncRoute(async (req, res) => {
      try {
        const { userCode, password } = req.body as {
          userCode?: string;
          password?: string;
        };
        const code = (userCode ?? '').trim().toUpperCase();
        const pass = (password ?? '').trim();

        if (!code || !pass) {
          res.status(400).json({ error: 'User ID and password are required.' });
          return;
        }

        const rateKey = `${req.ip}:${code}`;
        const limit = checkLoginRateLimit(rateKey);
        if (!limit.allowed) {
          res.status(429).json({
            error: `Too many failed login attempts. Try again in ${limit.retryAfterSeconds}s.`,
          });
          return;
        }

        const userRow = await db.queryOne<{
          id: number;
          user_code: string;
          email: string;
          role: string;
          password_hash: string;
          is_active: number;
        }>(
          `SELECT id, user_code, email, role, password_hash, is_active
           FROM users WHERE UPPER(user_code) = $1`,
          [code]
        );

        if (!userRow || !userRow.is_active) {
          recordFailedLogin(rateKey);
          res.status(401).json({ error: 'Invalid User ID or password.' });
          return;
        }

        let valid = false;
        if (userRow.role === 'admin') {
          const supaResult = await authenticateAdminWithSupabase({
            userCode: userRow.user_code,
            fallbackEmail: userRow.email,
            password: pass,
          });
          if (supaResult.mode === 'supabase') {
            valid = supaResult.authenticated;
          } else {
            const envAdminPass = process.env.ADMIN_DEFAULT_PASSCODE?.trim();
            if (envAdminPass) {
              const a = Buffer.from(pass);
              const b = Buffer.from(envAdminPass);
              valid = a.length === b.length && crypto.timingSafeEqual(a, b);
              if (!valid && userRow.password_hash) {
                valid = verifyPassword(pass, userRow.password_hash);
              }
            } else if (userRow.password_hash) {
              valid = verifyPassword(pass, userRow.password_hash);
            }
          }
        } else if (userRow.password_hash) {
          valid = verifyPassword(pass, userRow.password_hash);
        }

        if (!valid) {
          recordFailedLogin(rateKey);
          res.status(401).json({ error: 'Invalid User ID or password.' });
          return;
        }

        clearLoginAttempts(rateKey);
        await db.execute('UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = $1', [
          userRow.id,
        ]);

        const user = (await getAuthUserById(db, userRow.id))!;
        const token = signAuthToken({ id: user.id, role: user.role, userCode: user.userCode });

        await writeAuditLog(db, {
          userId: user.id,
          action: 'LOGIN',
          entityType: 'user',
          entityId: user.id,
          details: `${user.role} signed in`,
          ipAddress: req.ip,
        });

        res.json({ token, user });
      } catch {
        res.status(500).json({ error: 'Authentication service error.' });
      }
    })
  );

  app.post(
    '/api/auth/change-password',
    requireAuth,
    asyncRoute(async (req, res) => {
      const { currentPassword, newPassword } = req.body as {
        currentPassword?: string;
        newPassword?: string;
      };
      const user = req.authUser!;
      if (!newPassword || newPassword.trim().length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters long.' });
        return;
      }
      if (isValidDobFormat(newPassword.trim())) {
        res.status(400).json({
          error: 'New password cannot be a date of birth (YYYY-MM-DD or DD/MM/YYYY).',
        });
        return;
      }

      const row = await db.queryOne<{ password_hash: string; must_change_password: number }>(
        'SELECT password_hash, must_change_password FROM users WHERE id = $1',
        [user.id]
      );
      if (!row) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      if (!row.must_change_password) {
        if (!currentPassword || !verifyPassword(currentPassword.trim(), row.password_hash)) {
          res.status(400).json({ error: 'Current password is incorrect.' });
          return;
        }
      }

      if (verifyPassword(newPassword.trim(), row.password_hash)) {
        res.status(400).json({ error: 'New password must be different from your current password.' });
        return;
      }

      const newHash = hashPassword(newPassword.trim());
      await db.execute(
        `UPDATE users
         SET password_hash = $1, password_changed_at = CURRENT_TIMESTAMP, must_change_password = 0
         WHERE id = $2`,
        [newHash, user.id]
      );
      await writeAuditLog(db, {
        userId: user.id,
        action: 'PASSWORD_CHANGED',
        entityType: 'user',
        entityId: user.id,
        details: 'User updated password',
        ipAddress: req.ip,
      });

      const updatedUser = (await getAuthUserById(db, user.id))!;
      res.json({ ok: true, user: updatedUser });
    })
  );

  app.post(
    '/api/auth/reset-password',
    asyncRoute(async (req, res) => {
      const { userCode, email, dob, newPassword } = req.body as {
        userCode?: string;
        email?: string;
        dob?: string;
        newPassword?: string;
      };
      const code = (userCode ?? '').trim().toUpperCase();
      const mail = (email ?? '').trim().toLowerCase();
      const dobVal = (dob ?? '').trim();
      const pass = (newPassword ?? '').trim();

      if (!code || !mail || !dobVal || pass.length < 8) {
        res.status(400).json({
          error:
            'Provide College User ID, registered email, registered DOB (YYYY-MM-DD), and new password (8+ chars).',
        });
        return;
      }

      const row = await db.queryOne<{
        id: number;
        email: string;
        role: string;
        dob_hash: string | null;
      }>(
        `SELECT u.id, u.email, u.role, sp.dob_hash
         FROM users u
         LEFT JOIN student_profiles sp ON sp.user_id = u.id
         WHERE UPPER(u.user_code) = $1 AND u.is_active = 1`,
        [code]
      );

      if (!row || row.role !== 'student' || row.email.toLowerCase() !== mail || !row.dob_hash) {
        res.status(400).json({ error: 'Verification details do not match a registered student record.' });
        return;
      }

      if (!verifyPassword(dobVal, row.dob_hash)) {
        res.status(400).json({ error: 'Verification details do not match a registered student record.' });
        return;
      }

      await db.execute(
        `UPDATE users
         SET password_hash = $1, password_changed_at = CURRENT_TIMESTAMP, must_change_password = 0
         WHERE id = $2`,
        [hashPassword(pass), row.id]
      );
      await writeAuditLog(db, {
        userId: row.id,
        action: 'PASSWORD_RESET',
        entityType: 'user',
        entityId: row.id,
        details: 'Student completed DOB-verified password reset',
        ipAddress: req.ip,
      });
      res.json({ ok: true, message: 'Password reset successful. You can now sign in.' });
    })
  );

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: (req as { authUser?: AuthUser }).authUser });
  });

  // ==================== ACADEMICS & SETTINGS ====================
  app.get(
    '/api/academics/overview',
    requireAuth,
    asyncRoute(async (req, res) => {
      const years = await db.query<Record<string, unknown>>(
        'SELECT id, code, name, description, sort_order FROM academic_years ORDER BY sort_order'
      );
      const units = await db.query<Record<string, unknown>>(
        `SELECT pu.id, pu.academic_year_id, pu.unit_number, pu.name, pu.description, pu.syllabus,
                pu.learning_materials_json, pu.is_hidden,
                (SELECT COUNT(*) FROM questions q WHERE q.unit_id = pu.id AND q.status = 'published') AS question_count,
                (SELECT COUNT(*) FROM videos v WHERE v.unit_id = pu.id AND v.status = 'published') AS video_count
         FROM physics_units pu
         WHERE ($1 = 'admin' OR pu.is_hidden = 0)
         ORDER BY pu.academic_year_id, pu.unit_number`,
        [req.authUser!.role]
      );

      res.json({
        years: years.map((y) => ({
          id: Number(y.id),
          code: String(y.code),
          name: String(y.name),
          description: String(y.description),
          sortOrder: Number(y.sort_order),
        })),
        units: units.map((u) => ({
          id: Number(u.id),
          academicYearId: Number(u.academic_year_id),
          unitNumber: Number(u.unit_number),
          name: String(u.name),
          description: String(u.description),
          syllabus: String(u.syllabus),
          learningMaterials: JSON.parse(String(u.learning_materials_json || '[]')),
          isHidden: Boolean(u.is_hidden),
          questionCount: Number(u.question_count ?? 0),
          videoCount: Number(u.video_count ?? 0),
        })),
        settings: await getSystemChallengeSettings(db),
      });
    })
  );

  // ==================== STUDENT DASHBOARD & SIMULATIONS ====================
  app.get(
    '/api/student/dashboard',
    requireAuth,
    asyncRoute(async (req, res) => {
      await ensureTodayDailyChallenges(db);
      const user = req.authUser!;
      const todayKey = getKolkataDateKey();
      const weekStartKey = getKolkataWeekStartKey();
      const monthKey = getKolkataMonthKey();

      const profileRow = await db.queryOne<Record<string, unknown>>(
        `SELECT sp.*, ay.name AS year_name
         FROM student_profiles sp
         JOIN academic_years ay ON ay.id = sp.academic_year_id
         WHERE sp.user_id = $1`,
        [user.id]
      );

      const todayPtsRow = await db.queryOne<{ pts: number }>(
        `SELECT COALESCE(SUM(points), 0) AS pts
         FROM points_transactions WHERE user_id = $1 AND kolkata_date = $2::date`,
        [user.id, todayKey]
      );
      const weeklyPtsRow = await db.queryOne<{ pts: number }>(
        `SELECT COALESCE(SUM(points), 0) AS pts
         FROM points_transactions WHERE user_id = $1 AND kolkata_date >= $2::date`,
        [user.id, weekStartKey]
      );
      const monthlyPtsRow = await db.queryOne<{ pts: number }>(
        `SELECT COALESCE(SUM(points), 0) AS pts
         FROM points_transactions WHERE user_id = $1 AND to_char(kolkata_date, 'YYYY-MM') = $2`,
        [user.id, monthKey]
      );

      const collegeLb = await queryLeaderboard(db, { scope: 'college', currentUserId: user.id });
      const myRankEntry = collegeLb.find((e) => e.userId === user.id);

      const totalCorrect = Number(profileRow?.total_correct ?? 0);
      const totalAnswered = Number(profileRow?.total_answered ?? 0);
      const accuracyPct =
        totalAnswered > 0 ? Math.round((totalCorrect / totalAnswered) * 1000) / 10 : 0;

      const achievementsRows = await db.query<Record<string, unknown>>(
        `SELECT a.id, a.code, a.title, a.description, a.icon_name, sa.unlocked_at
         FROM achievements a
         LEFT JOIN student_achievements sa ON sa.achievement_id = a.id AND sa.user_id = $1
         ORDER BY a.id`,
        [user.id]
      );
      const achievements = achievementsRows.map((a) => ({
        id: Number(a.id),
        code: String(a.code),
        title: String(a.title),
        description: String(a.description),
        iconName: String(a.icon_name),
        unlocked: Boolean(a.unlocked_at),
        unlockedAt: a.unlocked_at ? String(a.unlocked_at) : undefined,
      }));

      const dailyRows = await db.query<Record<string, unknown>>(
        `SELECT dc.* FROM daily_challenges dc
         WHERE dc.kolkata_date = $1::date AND dc.is_active = 1
         ORDER BY dc.id`,
        [todayKey]
      );

      const completedDailyRows = await db.query<{ daily_type: string }>(
        `SELECT DISTINCT dc.daily_type
         FROM points_transactions pt
         JOIN daily_challenges dc ON dc.id = pt.daily_challenge_id
         WHERE pt.user_id = $1 AND pt.kolkata_date = $2::date`,
        [user.id, todayKey]
      );
      const completedDailyTypes = new Set(completedDailyRows.map((r) => r.daily_type));

      const dailyItems = await Promise.all(
        dailyRows.map(async (d) => {
          const qIds = JSON.parse(String(d.question_ids_json || '[]')) as number[];
          const firstQ = qIds[0]
            ? await db.queryOne<{ prompt: string; formula_latex: string | null }>(
                'SELECT prompt, formula_latex FROM questions WHERE id = $1',
                [qIds[0]]
              )
            : undefined;
          return {
            id: Number(d.id),
            dailyType: d.daily_type as 'question' | 'equation' | 'numerical' | 'five_quiz',
            title: String(d.title),
            rewardBonus: Number(d.reward_bonus),
            completedToday: completedDailyTypes.has(String(d.daily_type)),
            questionPreview: firstQ?.prompt,
            formulaLatex: firstQ?.formula_latex ?? undefined,
          };
        })
      );

      const recentRows = await db.query<Record<string, unknown>>(
        `SELECT cs.id, cs.category, ay.name AS year_name, COALESCE(pu.name, 'All Units') AS unit_name,
                cs.difficulty, cs.academic_marks, cs.max_academic_marks, cs.points_awarded,
                cs.accuracy_pct, cs.submitted_at
         FROM challenge_sessions cs
         JOIN academic_years ay ON ay.id = cs.academic_year_id
         LEFT JOIN physics_units pu ON pu.id = cs.unit_id
         WHERE cs.user_id = $1 AND cs.status = 'completed'
         ORDER BY cs.submitted_at DESC, cs.id DESC
         LIMIT 6`,
        [user.id]
      );
      const recentChallenges = recentRows.map((r) => ({
        id: Number(r.id),
        category: r.category as ChallengeCategory,
        academicYearName: String(r.year_name),
        unitName: String(r.unit_name),
        difficulty: String(r.difficulty),
        academicMarks: Number(r.academic_marks),
        maxAcademicMarks: Number(r.max_academic_marks),
        pointsAwarded: Number(r.points_awarded),
        accuracyPct: Number(r.accuracy_pct),
        submittedAt: String(r.submitted_at),
      }));

      const categoryAnswerRows = await db.query<Record<string, unknown>>(
        `SELECT cs.category, sa.is_correct, cs.submitted_at, cs.id AS session_id, sa.id AS answer_id
         FROM student_answers sa
         JOIN challenge_sessions cs ON cs.id = sa.session_id
         WHERE cs.user_id = $1 AND cs.status = 'completed'
         ORDER BY cs.submitted_at ASC, cs.id ASC, sa.id ASC`,
        [user.id]
      );

      const categoryStreakMap = new Map<
        string,
        { currentStreak: number; longestStreak: number; run: number }
      >();
      for (const row of categoryAnswerRows) {
        const category = String(row.category);
        const state = categoryStreakMap.get(category) ?? {
          currentStreak: 0,
          longestStreak: 0,
          run: 0,
        };
        if (Number(row.is_correct) === 1) {
          state.run += 1;
          state.longestStreak = Math.max(state.longestStreak, state.run);
        } else {
          state.run = 0;
        }
        state.currentStreak = state.run;
        categoryStreakMap.set(category, state);
      }

      const categoryStreaks = [
        'physics_quiz',
        'equation_challenge',
        'numerical_challenge',
        'true_false',
        'match_formula',
        'abbreviation',
      ].map((category) => {
        const state = categoryStreakMap.get(category);
        return {
          category: category as ChallengeCategory,
          currentStreak: state?.currentStreak ?? 0,
          longestStreak: state?.longestStreak ?? 0,
        };
      });

      const aiRecRows = await db.query<Record<string, unknown>>(
        `SELECT ar.id, ar.unit_id, ar.recommendation_json, pu.name AS unit_name
         FROM ai_recommendations ar
         JOIN physics_units pu ON pu.id = ar.unit_id
         WHERE ar.student_user_id = $1 AND ar.status = 'approved'
         ORDER BY ar.reviewed_at DESC, ar.id DESC LIMIT 10`,
        [user.id]
      );
      const aiRecommendations = aiRecRows.map((row) => {
        const recommendation = JSON.parse(String(row.recommendation_json)) as Record<string, unknown>;
        return {
          id: Number(row.id),
          unitId: Number(row.unit_id),
          unitName: String(row.unit_name),
          focus: String(recommendation.focus),
          reason: String(recommendation.reason),
          activities: Array.isArray(recommendation.activities)
            ? recommendation.activities.map(String)
            : [],
          difficulty: String(recommendation.difficulty),
        };
      });

      const videoRows = await db.query<Record<string, unknown>>(
        `SELECT v.id, v.title, v.description, v.duration_label, v.video_url, v.topic_tag,
                pu.name AS unit_name, ay.name AS year_name
         FROM videos v
         JOIN physics_units pu ON pu.id = v.unit_id
         JOIN academic_years ay ON ay.id = v.academic_year_id
         WHERE v.status = 'published'
         ORDER BY v.id DESC LIMIT 8`
      );
      const videos = videoRows.map((v) => ({
        id: Number(v.id),
        title: String(v.title),
        description: String(v.description),
        durationLabel: String(v.duration_label),
        videoUrl: String(v.video_url),
        topicTag: String(v.topic_tag),
        unitName: String(v.unit_name),
        academicYearName: String(v.year_name),
      }));

      const announcementRows = await db.query<Record<string, unknown>>(
        `SELECT a.id, a.title, a.body, a.priority,
                COALESCE(ay.name, 'All Academic Years') AS target_year_name, a.created_at
         FROM announcements a
         LEFT JOIN academic_years ay ON ay.id = a.target_year_id
         ORDER BY a.id DESC LIMIT 6`
      );
      const announcements = announcementRows.map((a) => ({
        id: Number(a.id),
        title: String(a.title),
        body: String(a.body),
        priority: a.priority as 'normal' | 'important',
        targetYearName: String(a.target_year_name),
        createdAt: String(a.created_at),
      }));

      const railRows = await db.query<Record<string, unknown>>(
        `SELECT q.id, q.subtype, q.prompt, q.correct_answer, q.explanation, pu.name AS unit_name
         FROM questions q
         JOIN physics_units pu ON pu.id = q.unit_id
         WHERE q.academic_year_id = $1 AND q.status = 'published'
           AND q.subtype IN ('2_mark', '5_mark')
         ORDER BY
           CASE q.subtype WHEN '2_mark' THEN 0 ELSE 1 END,
           q.id DESC
         LIMIT 8`,
        [Number(profileRow?.academic_year_id ?? user.academicYearId ?? 0)]
      );
      const railQuestions = railRows.map((q) => ({
        id: Number(q.id),
        subtype: String(q.subtype) as '2_mark' | '5_mark',
        prompt: String(q.prompt),
        correctAnswer: String(q.correct_answer),
        explanation: String(q.explanation),
        unitName: String(q.unit_name),
      }));

      const eqOfDay =
        dailyItems.find((i) => i.dailyType === 'equation') ??
        ({
          title: 'Maxwell-Faraday Induction',
          formulaLatex: '\\nabla \\times \\vec{E} = -\\frac{\\partial \\vec{B}}{\\partial t}',
          questionPreview:
            'Time-varying magnetic flux induces a non-conservative circulating electric field.',
        });

      const studyMaterials = profileRow?.academic_year_id
        ? (
            await db.query<Record<string, unknown>>(
              `SELECT sm.id, sm.academic_year_id, ay.name AS academic_year_name, sm.unit_id,
                      pu.name AS unit_name, sm.semester, sm.topic, sm.title, sm.summary,
                      sm.content, sm.source_filename, sm.file_type, sm.status
               FROM study_materials sm
               JOIN academic_years ay ON ay.id = sm.academic_year_id
               LEFT JOIN physics_units pu ON pu.id = sm.unit_id
               WHERE sm.academic_year_id = $1 AND sm.status = 'published'
               ORDER BY sm.topic, sm.id`,
              [Number(profileRow.academic_year_id)]
            )
          ).map((material) => ({
            id: Number(material.id),
            academicYearId: Number(material.academic_year_id),
            academicYearName: String(material.academic_year_name),
            unitId: material.unit_id == null ? null : Number(material.unit_id),
            unitName: material.unit_name == null ? null : String(material.unit_name),
            semester: material.semester == null ? null : String(material.semester),
            topic: String(material.topic),
            title: String(material.title),
            summary: String(material.summary),
            content: String(material.content),
            sourceFilename: String(material.source_filename),
            fileType: String(material.file_type),
          }))
        : [];

<<<<<<< HEAD
      const [weeklyLeaderboard, monthlyLeaderboard] = await Promise.all([
        queryLeaderboard(db, { scope: 'weekly', currentUserId: user.id }),
        queryLeaderboard(db, { scope: 'monthly', currentUserId: user.id }),
      ]);

      res.json({
        profile: {
          name: user.name,
          registerNumber: user.registerNumber ?? 'N/A',
          userCode: user.userCode,
          academicYearId: user.academicYearId ?? 1,
          academicYearName: user.academicYearName ?? 'UG First Year',
          totalPoints: Number(profileRow?.total_points ?? 0),
          todayPoints: Number(todayPtsRow?.pts ?? 0),
          weeklyPoints: Number(weeklyPtsRow?.pts ?? 0),
          monthlyPoints: Number(monthlyPtsRow?.pts ?? 0),
          completedChallenges: Number(profileRow?.total_challenges ?? 0),
          accuracyPct,
          leaderboardRank: myRankEntry?.rank ?? 1,
          currentStreak: Number(profileRow?.current_streak ?? 0),
          longestStreak: Number(profileRow?.longest_streak ?? 0),
=======
    res.json({
      profile: {
        name: user.name,
        registerNumber: user.registerNumber ?? 'N/A',
        userCode: user.userCode,
        academicYearId: user.academicYearId ?? 1,
        academicYearName: user.academicYearName ?? 'UG First Year',
        totalPoints: Number(profileRow?.total_points ?? 0),
        coins: Number(profileRow?.coins ?? 500),
        todayPoints: todayPts,
        weeklyPoints: weeklyPts,
        monthlyPoints: monthlyPts,
        completedChallenges: Number(profileRow?.total_challenges ?? 0),
        accuracyPct,
        leaderboardRank: myRankEntry?.rank ?? 1,
        currentStreak: Number(profileRow?.current_streak ?? 0),
        longestStreak: Number(profileRow?.longest_streak ?? 0),
      },
      categoryStreaks,
      achievements,
      daily: {
        kolkataDate: todayKey,
        items: dailyItems,
        equationOfTheDay: {
          title: eqOfDay.title || 'Equation of the Day',
          formulaLatex: eqOfDay.formulaLatex || 'E^2 = (pc)^2 + (m_0 c^2)^2',
          meaning: eqOfDay.questionPreview || 'Relativistic energy-momentum invariant relation.',
          unitName: user.academicYearName ?? 'Department Core',
>>>>>>> 4de4f6f (Updated Physics Arena project)
        },
        categoryStreaks,
        achievements,
        daily: {
          kolkataDate: todayKey,
          items: dailyItems,
          equationOfTheDay: {
            title: eqOfDay.title || 'Equation of the Day',
            formulaLatex: eqOfDay.formulaLatex || 'E^2 = (pc)^2 + (m_0 c^2)^2',
            meaning: eqOfDay.questionPreview || 'Relativistic energy-momentum invariant relation.',
            unitName: user.academicYearName ?? 'Department Core',
          },
          animationOfTheDay: {
            simId: 'projectile',
            title: 'Projectile Motion Lab',
            subtitle:
              'Explore parabolic trajectory, horizontal range R, and launch angle optimization.',
            formulaLatex: 'R = \\frac{v_0^2 \\sin(2\\theta)}{g}',
          },
        },
        recentChallenges,
        aiRecommendations,
        studyMaterials,
        weeklyLeaderboard: weeklyLeaderboard.slice(0, 5),
        monthlyLeaderboard: monthlyLeaderboard.slice(0, 5),
        videos,
        announcements,
        railQuestions,
      });
    })
  );

  app.get(
    '/api/student/simulations/progress',
    requireAuth,
    asyncRoute(async (req, res) => {
      const rows = await db.query<{ sim_id: string; completed_at: string }>(
        'SELECT sim_id, completed_at FROM simulation_progress WHERE user_id = $1',
        [req.authUser!.id]
      );
      res.json({ completedIds: rows.map((r) => r.sim_id) });
    })
  );

  app.post(
    '/api/student/simulations/:simId/complete',
    requireAuth,
    asyncRoute(async (req, res) => {
      const simId = String(req.params.simId ?? '').trim();
      if (!simId) {
        res.status(400).json({ error: 'Invalid simulation ID' });
        return;
      }
      await db.execute(
        `INSERT INTO simulation_progress (user_id, sim_id)
         VALUES ($1, $2)
         ON CONFLICT (user_id, sim_id) DO NOTHING`,
        [req.authUser!.id, simId]
      );
      res.json({ ok: true, simId });
    })
  );

  // ==================== CHALLENGES ====================
<<<<<<< HEAD
  app.post(
    '/api/challenges/start',
    requireAuth,
    asyncRoute(async (req, res) => {
      const { category, academicYearId, unitId, difficulty, questionCount, timerSeconds } =
        req.body as {
          category: ChallengeCategory;
          academicYearId: number;
          unitId: number | 'all';
          difficulty: Difficulty;
          questionCount: number;
          timerSeconds: number;
        };

      const settings = await getSystemChallengeSettings(db);
      const validCategories: ChallengeCategory[] = [
        'physics_quiz',
        'equation_challenge',
        'numerical_challenge',
        'true_false',
        'match_formula',
        'abbreviation',
      ];
      if (!validCategories.includes(category)) {
        res.status(400).json({ error: 'Invalid challenge category.' });
        return;
=======
  app.post('/api/challenges/start', requireAuth, (req: AuthenticatedRequest, res) => {
    const {
      category,
      academicYearId,
      unitId,
      difficulty,
      questionCount,
      timerSeconds,
      challengeMode,
    } = req.body as {
      category: ChallengeCategory;
      academicYearId: number;
      unitId: number | 'all';
      difficulty: Difficulty;
      questionCount: number;
      timerSeconds: number;
      challengeMode?: string;
    };

    const settings = getSystemChallengeSettings(db);
    const validCategories: ChallengeCategory[] = [
      'physics_quiz',
      'equation_challenge',
      'numerical_challenge',
      'true_false',
      'match_formula',
      'abbreviation',
    ];
    if (!validCategories.includes(category)) {
      res.status(400).json({ error: 'Invalid challenge category.' });
      return;
    }
    if (challengeMode !== undefined && (challengeMode !== 'formula' || category !== 'equation_challenge')) {
      res.status(400).json({ error: 'Formula Challenge mode is only valid for equation challenges.' });
      return;
    }
    const count = ALLOWED_QUESTION_COUNTS.includes(questionCount as 10 | 15 | 20 | 25 | 50)
      ? questionCount
      : 10;
    let timer: number;
    if (category === 'numerical_challenge') {
      const requestedTimer = Number(timerSeconds ?? 15);
      if (!NUMERICAL_CHALLENGE_TIMER_OPTIONS.some((option) => option === requestedTimer)) {
        res.status(400).json({ error: 'Numeric Challenge time must be 15, 30, 45, or 60 seconds.' });
        return;
      }
      timer = requestedTimer;
    } else {
      timer = Math.max(
        Number(settings.minTimerSeconds ?? 10),
        Math.min(Number(settings.maxTimerSeconds ?? 50), Number(timerSeconds || settings.defaultTimerSeconds || 15))
      );
    }

    const yearRow = db
      .prepare('SELECT id, name FROM academic_years WHERE id = ?')
      .get(Number(academicYearId)) as { id: number; name: string } | undefined;
    if (!yearRow) {
      res.status(400).json({ error: 'Selected academic year not found.' });
      return;
    }

    let unitName = 'All Units';
    let numericUnitId: number | null = null;
    if (unitId !== 'all' && unitId !== undefined && unitId !== null) {
      const unitRow = db
        .prepare('SELECT id, name FROM physics_units WHERE id = ?')
        .get(Number(unitId)) as { id: number; name: string } | undefined;
      if (unitRow) {
        numericUnitId = unitRow.id;
        unitName = unitRow.name;
>>>>>>> 4de4f6f (Updated Physics Arena project)
      }
      const count = ALLOWED_QUESTION_COUNTS.includes(questionCount as 10 | 15 | 20 | 25 | 50)
        ? questionCount
        : 10;
      const timer = Math.max(
        Number(settings.minTimerSeconds ?? 10),
        Math.min(
          Number(settings.maxTimerSeconds ?? 50),
          Number(timerSeconds || settings.defaultTimerSeconds || 15)
        )
      );

<<<<<<< HEAD
      const yearRow = await db.queryOne<{ id: number; name: string }>(
        'SELECT id, name FROM academic_years WHERE id = $1',
        [Number(academicYearId)]
      );
      if (!yearRow) {
        res.status(400).json({ error: 'Selected academic year not found.' });
        return;
      }
=======
    // Tiered random selection from question bank:
    // 1) Exact match (year + unit + category + difficulty)
    // 2) Same year + category (any unit / difficulty)
    // 3) Same category across department to satisfy requested question count cleanly
    const selectedIds = new Set<number>();
    const pickedRows: Array<Record<string, unknown>> = [];
    const formulaQuestionFilter =
      challengeMode === 'formula' ? " AND subtype LIKE 'Formula Challenge%'" : '';
>>>>>>> 4de4f6f (Updated Physics Arena project)

      let unitName = 'All Units';
      let numericUnitId: number | null = null;
      if (unitId !== 'all' && unitId !== undefined && unitId !== null) {
        const unitRow = await db.queryOne<{ id: number; name: string }>(
          'SELECT id, name FROM physics_units WHERE id = $1',
          [Number(unitId)]
        );
        if (unitRow) {
          numericUnitId = Number(unitRow.id);
          unitName = unitRow.name;
        }
      }

<<<<<<< HEAD
      const selectedIds = new Set<number>();
      const pickedRows: Array<Record<string, unknown>> = [];

      const addPool = async (sql: string, params: SqlParam[]) => {
        if (pickedRows.length >= count) return;
        const rows = await db.query<Record<string, unknown>>(sql, params);
        for (const r of shuffleArray(rows)) {
          const qId = Number(r.id);
          if (!selectedIds.has(qId)) {
            selectedIds.add(qId);
            pickedRows.push(r);
            if (pickedRows.length >= count) break;
          }
        }
      };

      if (numericUnitId && difficulty !== 'mixed') {
        await addPool(
          `SELECT * FROM questions
           WHERE status = 'published' AND category = $1 AND academic_year_id = $2
             AND unit_id = $3 AND difficulty = $4`,
          [category, Number(yearRow.id), numericUnitId, difficulty]
        );
      }
      if (numericUnitId) {
        await addPool(
          `SELECT * FROM questions
           WHERE status = 'published' AND category = $1 AND academic_year_id = $2 AND unit_id = $3`,
          [category, Number(yearRow.id), numericUnitId]
        );
      }
      if (difficulty !== 'mixed') {
        await addPool(
          `SELECT * FROM questions
           WHERE status = 'published' AND category = $1 AND academic_year_id = $2 AND difficulty = $3`,
          [category, Number(yearRow.id), difficulty]
        );
      }
      await addPool(
        `SELECT * FROM questions
         WHERE status = 'published' AND category = $1 AND academic_year_id = $2`,
        [category, Number(yearRow.id)]
      );
      await addPool(`SELECT * FROM questions WHERE status = 'published' AND category = $1`, [
=======
    if (numericUnitId && difficulty !== 'mixed') {
      addPool(
        `SELECT * FROM questions WHERE status = 'published' AND category = ? AND academic_year_id = ? AND unit_id = ? AND difficulty = ?${formulaQuestionFilter}`,
        [category, yearRow.id, numericUnitId, difficulty]
      );
    }
    if (numericUnitId) {
      addPool(
        `SELECT * FROM questions WHERE status = 'published' AND category = ? AND academic_year_id = ? AND unit_id = ?${formulaQuestionFilter}`,
        [category, yearRow.id, numericUnitId]
      );
    }
    if (difficulty !== 'mixed') {
      addPool(
        `SELECT * FROM questions WHERE status = 'published' AND category = ? AND academic_year_id = ? AND difficulty = ?${formulaQuestionFilter}`,
        [category, yearRow.id, difficulty]
      );
    }
    addPool(
      `SELECT * FROM questions WHERE status = 'published' AND category = ? AND academic_year_id = ?${formulaQuestionFilter}`,
      [category, yearRow.id]
    );
    addPool(
      `SELECT * FROM questions WHERE status = 'published' AND category = ?${formulaQuestionFilter}`,
      [category]
    );

    if (pickedRows.length === 0) {
      res.status(404).json({
        error:
          challengeMode === 'formula'
            ? 'No published formula questions are available yet.'
            : 'No published questions available for this challenge category yet.',
      });
      return;
    }

    const finalQuestions = shuffleArray(pickedRows).slice(0, count);
    const questionIds = finalQuestions.map((q) => Number(q.id));

    const insertRes = db
      .prepare(
        `INSERT INTO challenge_sessions (
          user_id, academic_year_id, unit_id, category, difficulty, question_count, timer_seconds,
          is_daily, question_ids_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(
        req.authUser!.id,
        yearRow.id,
        numericUnitId,
>>>>>>> 4de4f6f (Updated Physics Arena project)
        category,
      ]);

      if (pickedRows.length === 0) {
        res.status(404).json({
          error: 'No published questions available for this challenge category yet.',
        });
        return;
      }

      const finalQuestions = shuffleArray(pickedRows).slice(0, count);
      const questionIds = finalQuestions.map((q) => Number(q.id));

      const sessionRow = await db.queryOne<{ id: number; started_at: string }>(
        `INSERT INTO challenge_sessions (
           user_id, academic_year_id, unit_id, category, difficulty, question_count, timer_seconds,
           is_daily, question_ids_json
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $8)
         RETURNING id, started_at`,
        [
          req.authUser!.id,
          Number(yearRow.id),
          numericUnitId,
          category,
          difficulty,
          finalQuestions.length,
          timer,
          JSON.stringify(questionIds),
        ]
      );

      res.json({
        sessionId: Number(sessionRow!.id),
        category,
        academicYearName: yearRow.name,
        unitName,
        difficulty,
        questionCount: finalQuestions.length,
        timerSeconds: timer,
        startedAt: String(sessionRow!.started_at),
        questions: finalQuestions.map(mapQuestionForClient),
      });
    })
  );

  app.post(
    '/api/challenges/start-daily',
    requireAuth,
    asyncRoute(async (req, res) => {
      await ensureTodayDailyChallenges(db);
      const { dailyType } = req.body as {
        dailyType: 'question' | 'equation' | 'numerical' | 'five_quiz';
      };
      const todayKey = getKolkataDateKey();
      const daily = await db.queryOne<Record<string, unknown>>(
        `SELECT * FROM daily_challenges
         WHERE kolkata_date = $1::date AND daily_type = $2 AND is_active = 1`,
        [todayKey, dailyType]
      );

      if (!daily) {
        res.status(404).json({ error: 'Daily challenge not scheduled for today.' });
        return;
      }

<<<<<<< HEAD
      const alreadyDone = await db.queryOne(
        `SELECT id FROM points_transactions
         WHERE user_id = $1 AND daily_challenge_id = $2 AND kolkata_date = $3::date`,
        [req.authUser!.id, Number(daily.id), todayKey]
      );
=======
    res.json({
      sessionId,
      category,
      challengeMode,
      academicYearName: yearRow.name,
      unitName,
      difficulty,
      questionCount: finalQuestions.length,
      timerSeconds: timer,
      startedAt: sessionRow.started_at,
      questions: finalQuestions.map(mapQuestionForClient),
    });
  });
>>>>>>> 4de4f6f (Updated Physics Arena project)

      if (alreadyDone) {
        res.status(409).json({ error: 'You have already completed this daily challenge today.' });
        return;
      }

      const qIds = JSON.parse(String(daily.question_ids_json || '[]')) as number[];
      const rows = qIds.length
        ? await db.query<Record<string, unknown>>(
            `SELECT * FROM questions WHERE id IN (${qIds.map((_, i) => `$${i + 1}`).join(',')})`,
            qIds
          )
        : [];

      if (rows.length === 0) {
        res.status(404).json({ error: 'Daily questions unavailable.' });
        return;
      }

      const firstRow = rows[0];
      const category: ChallengeCategory =
        dailyType === 'equation'
          ? 'equation_challenge'
          : dailyType === 'numerical'
          ? 'numerical_challenge'
          : 'physics_quiz';

      const sessionRow = await db.queryOne<{ id: number; started_at: string }>(
        `INSERT INTO challenge_sessions (
           user_id, academic_year_id, unit_id, category, difficulty, question_count, timer_seconds,
           is_daily, daily_type, question_ids_json
         ) VALUES ($1, $2, $3, $4, 'mixed', $5, 30, 1, $6, $7)
         RETURNING id, started_at`,
        [
          req.authUser!.id,
          Number(firstRow.academic_year_id),
          Number(firstRow.unit_id),
          category,
          rows.length,
          dailyType,
          JSON.stringify(rows.map((r) => Number(r.id))),
        ]
      );

      res.json({
        sessionId: Number(sessionRow!.id),
        category,
        academicYearName: 'Daily Arena',
        unitName: String(daily.title),
        difficulty: 'mixed',
        questionCount: rows.length,
        timerSeconds: 15,
        startedAt: String(sessionRow!.started_at),
        questions: rows.map(mapQuestionForClient),
      });
    })
  );

  app.post(
    '/api/challenges/:sessionId/answer-preview',
    requireAuth,
    asyncRoute(async (req, res) => {
      const sessionId = Number(req.params.sessionId);
      const questionId = Number(req.body?.questionId);
      const user = req.authUser!;
      const selectedAnswer =
        typeof req.body?.selectedAnswer === 'string' ? req.body.selectedAnswer.trim() : '';
      const selectedUnit =
        typeof req.body?.selectedUnit === 'string' ? req.body.selectedUnit.trim() : undefined;
      if (!Number.isSafeInteger(sessionId) || !Number.isSafeInteger(questionId) || !selectedAnswer) {
        res.status(400).json({ error: 'A valid question and answer are required.' });
        return;
      }

<<<<<<< HEAD
      const session = await db.queryOne<{
        status: string;
        question_ids_json: string;
        timer_seconds: number;
      }>(
        'SELECT status, question_ids_json, timer_seconds FROM challenge_sessions WHERE id = $1 AND user_id = $2',
        [sessionId, user.id]
      );
=======
  app.post('/api/challenges/:sessionId/hint', requireAuth, (req: AuthenticatedRequest, res) => {
    const sessionId = Number(req.params.sessionId);
    const questionId = Number(req.body?.questionId);
    const user = req.authUser!;

    if (user.role !== 'student') {
      res.status(403).json({ error: 'Only students can purchase numerical challenge hints.' });
      return;
    }
    if (!Number.isSafeInteger(sessionId) || !Number.isSafeInteger(questionId) || questionId <= 0) {
      res.status(400).json({ error: 'A valid challenge and question are required.' });
      return;
    }

    const session = db
      .prepare(
        'SELECT status, category, question_ids_json FROM challenge_sessions WHERE id = ? AND user_id = ?'
      )
      .get(sessionId, user.id) as
      | { status: string; category: string; question_ids_json: string }
      | undefined;
    if (!session) {
      res.status(404).json({ error: 'Challenge session not found.' });
      return;
    }
    const questionIds = JSON.parse(session.question_ids_json) as number[];
    if (
      session.status !== 'in_progress' ||
      session.category !== 'numerical_challenge' ||
      !questionIds.includes(questionId)
    ) {
      res.status(400).json({ error: 'Paid hints are only available for an active Numerical Challenge question.' });
      return;
    }

    const formulaQuestion = db
      .prepare(
        `SELECT id FROM questions
         WHERE id = ? AND category = 'numerical_challenge'
           AND formula_latex IS NOT NULL AND trim(formula_latex) <> ''`
      )
      .get(questionId);
    if (!formulaQuestion) {
      res.status(400).json({ error: 'This question does not have a Numerical Challenge formula hint.' });
      return;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const profile = db
        .prepare('SELECT coins FROM student_profiles WHERE user_id = ?')
        .get(user.id) as { coins: number } | undefined;
      if (!profile) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Student coin balance not found.' });
        return;
      }

      const existingPurchase = db
        .prepare('SELECT 1 FROM challenge_hint_purchases WHERE session_id = ? AND question_id = ?')
        .get(sessionId, questionId);
      if (existingPurchase) {
        db.exec('COMMIT');
        res.json({ coinsBalance: Number(profile.coins), alreadyPurchased: true });
        return;
      }
      if (Number(profile.coins) < NUMERICAL_HINT_COST) {
        db.exec('ROLLBACK');
        res.status(402).json({
          error: `You need ${NUMERICAL_HINT_COST} coins to use this hint.`,
          coinsBalance: Number(profile.coins),
        });
        return;
      }

      db.prepare('UPDATE student_profiles SET coins = coins - ? WHERE user_id = ?').run(
        NUMERICAL_HINT_COST,
        user.id
      );
      db.prepare(
        `INSERT INTO challenge_hint_purchases (user_id, session_id, question_id, coins_spent)
         VALUES (?, ?, ?, ?)`
      ).run(user.id, sessionId, questionId, NUMERICAL_HINT_COST);

      const coinsBalance = Number(
        (db.prepare('SELECT coins FROM student_profiles WHERE user_id = ?').get(user.id) as { coins: number }).coins
      );
      db.exec('COMMIT');
      res.json({ coinsBalance, alreadyPurchased: false });
    } catch (error) {
      db.exec('ROLLBACK');
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Unable to purchase the hint.',
      });
    }
  });

  app.post('/api/challenges/:sessionId/answer-preview', requireAuth, (req: AuthenticatedRequest, res) => {
    const sessionId = Number(req.params.sessionId);
    const questionId = Number(req.body?.questionId);
    const user = req.authUser!;
    const selectedAnswer =
      typeof req.body?.selectedAnswer === 'string' ? req.body.selectedAnswer.trim() : '';
    const selectedUnit =
      typeof req.body?.selectedUnit === 'string' ? req.body.selectedUnit.trim() : undefined;
    if (!Number.isSafeInteger(sessionId) || !Number.isSafeInteger(questionId) || !selectedAnswer) {
      res.status(400).json({ error: 'A valid question and answer are required.' });
      return;
    }
>>>>>>> 4de4f6f (Updated Physics Arena project)

      if (!session) {
        res.status(404).json({ error: 'Challenge session not found.' });
        return;
      }
      if (session.status !== 'in_progress') {
        res.status(409).json({ error: 'Challenge is no longer in progress.' });
        return;
      }

      const timeSpentSeconds = Math.max(
        0,
        Math.min(Number(session.timer_seconds), Number(req.body?.timeSpentSeconds ?? 0))
      );

      const questionIds = JSON.parse(session.question_ids_json) as number[];
      if (!questionIds.includes(questionId)) {
        res.status(404).json({ error: 'Question does not belong to this challenge.' });
        return;
      }

      const question = await db.queryOne<Record<string, unknown>>(
        `SELECT category, correct_answer, expected_unit, numerical_tolerance, explanation, formula_latex
         FROM questions WHERE id = $1`,
        [questionId]
      );

      if (!question) {
        res.status(404).json({ error: 'Question not found.' });
        return;
      }

      const answerStatus = evaluateChallengeAnswer({
        category: question.category as ChallengeCategory,
        submittedAnswer: selectedAnswer,
        submittedUnit: selectedUnit,
        correctAnswer: String(question.correct_answer),
        expectedUnit: question.expected_unit ? String(question.expected_unit) : '',
        numericalTolerance: Number(question.numerical_tolerance ?? 2),
      });

      const settings = await getSystemChallengeSettings(db);
      res.json({
        questionId,
        category: question.category as ChallengeCategory,
        answerStatus,
        correctAnswer:
          question.category === 'numerical_challenge' && question.expected_unit
            ? `${String(question.correct_answer)} ${String(question.expected_unit)}`
            : String(question.correct_answer),
        explanation: String(question.explanation),
        pointsEarned: getTimedAnswerPoints(
          answerStatus,
          timeSpentSeconds,
          Number(session.timer_seconds),
          Number(settings.baseMaxScore ?? 950),
          Number(settings.finalSecondBonus ?? 50),
          Number(settings.maxScore ?? 1000)
        ),
        formulaLatex: question.formula_latex ? String(question.formula_latex) : undefined,
      });
    })
  );

  app.post(
    '/api/challenges/:sessionId/security-event',
    requireAuth,
    asyncRoute(async (req, res) => {
      const sessionId = Number(req.params.sessionId);
      const user = req.authUser!;
      const action = typeof req.body?.action === 'string' ? req.body.action.trim().slice(0, 80) : '';
      const questionId = Number(req.body?.questionId);
      const allowedActions = new Set([
        'CHALLENGE_COPY_ATTEMPT',
        'CHALLENGE_CUT_ATTEMPT',
        'CHALLENGE_PASTE_ATTEMPT',
        'CHALLENGE_CONTEXT_MENU_ATTEMPT',
        'CHALLENGE_SCREENSHOT_ATTEMPT',
        'CHALLENGE_PRINT_ATTEMPT',
        'CHALLENGE_SELECT_ALL_ATTEMPT',
        'CHALLENGE_DEVTOOLS_ATTEMPT',
        'CHALLENGE_TAB_SWITCH',
      ]);

      if (!Number.isSafeInteger(sessionId) || !allowedActions.has(action)) {
        res.status(400).json({ error: 'Invalid challenge security event.' });
        return;
      }
      const session = await db.queryOne<{ status: string }>(
        'SELECT status FROM challenge_sessions WHERE id = $1 AND user_id = $2',
        [sessionId, user.id]
      );
      if (!session || session.status !== 'in_progress') {
        res.status(404).json({ error: 'Active challenge session not found.' });
        return;
      }

      const questionLabel = Number.isSafeInteger(questionId) ? ` Question ${questionId}.` : '';
      await writeAuditLog(db, {
        userId: user.id,
        action,
        entityType: 'challenge_session',
        entityId: sessionId,
        details: `Challenge security event detected.${questionLabel}`,
        ipAddress: req.ip,
      });
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/challenges/:sessionId/submit',
    requireAuth,
    asyncRoute(async (req, res) => {
      const sessionId = Number(req.params.sessionId);
      const user = req.authUser!;
      const { answers } = req.body as {
        answers: Array<{
          questionId: number;
          selectedAnswer?: string;
          selectedUnit?: string;
          timeSpentSeconds?: number;
        }>;
      };

      const session = await db.queryOne<Record<string, unknown>>(
        `SELECT cs.*, ay.name AS year_name, COALESCE(pu.name, 'All Units') AS unit_name
         FROM challenge_sessions cs
         JOIN academic_years ay ON ay.id = cs.academic_year_id
         LEFT JOIN physics_units pu ON pu.id = cs.unit_id
         WHERE cs.id = $1 AND cs.user_id = $2`,
        [sessionId, user.id]
      );

      if (!session) {
        res.status(404).json({ error: 'Challenge session not found.' });
        return;
      }
<<<<<<< HEAD
      if (session.status !== 'in_progress') {
        res.status(409).json({
          error: 'Challenge already submitted. Duplicate scoring is blocked.',
        });
=======


    }

    const startedMs = new Date(String(session.started_at) + 'Z').getTime();
    const serverElapsed = Math.max(1, Math.round((Date.now() - startedMs) / 1000));
    const maxPossibleSeconds = questionIds.length * Number(session.timer_seconds) + 15;
    const validatedTimeTaken = Math.min(serverElapsed, maxPossibleSeconds);

    const placeholders = questionIds.map(() => '?').join(',');
    const questionRows = db
      .prepare(`SELECT * FROM questions WHERE id IN (${placeholders})`)
      .all(...questionIds) as Array<Record<string, unknown>>;
    const questionById = new Map<number, Record<string, unknown>>(
      questionRows.map((q) => [Number(q.id), q])
    );

    const statuses: Array<'correct' | 'wrong' | 'unanswered'> = [];
    const reviewItems: Array<{
      questionId: number;
      prompt: string;
      category: ChallengeCategory;
      selectedAnswer: string;
      correctAnswer: string;
      answerStatus: 'correct' | 'wrong' | 'unanswered';
      pointsEarned: number;
      formulaLatex?: string;
      explanation: string;
      stepByStep?: string[];
      timeSpentSeconds: number;
    }> = [];

    for (const qId of questionIds) {
      const q = questionById.get(qId);
      if (!q) continue;
      const submitted = answerMap.get(qId);
      const selectedRaw = submitted?.selectedAnswer ?? '';
      const qCat = q.category as ChallengeCategory;
      const expected = String(q.correct_answer);

      const status = evaluateChallengeAnswer({
        category: qCat,
        submittedAnswer: selectedRaw,
        submittedUnit: submitted?.selectedUnit,
        correctAnswer: expected,
        expectedUnit: q.expected_unit ? String(q.expected_unit) : '',
        numericalTolerance: Number(q.numerical_tolerance ?? 2),
      });

      statuses.push(status);
      reviewItems.push({
        questionId: qId,
        prompt: String(q.prompt),
        category: qCat,
        selectedAnswer:
          qCat === 'numerical_challenge' && selectedRaw && submitted?.selectedUnit
            ? `${selectedRaw} ${submitted.selectedUnit}`
            : selectedRaw || 'Not Answered',
        correctAnswer:
          qCat === 'numerical_challenge' && q.expected_unit
            ? `${expected} ${String(q.expected_unit)}`
            : expected,
        answerStatus: status,
        pointsEarned: getTimedAnswerPoints(
          status,
          submitted?.timeSpentSeconds ?? Number(session.timer_seconds),
          Number(session.timer_seconds),
          Number(getSystemChallengeSettings(db).baseMaxScore ?? 950),
          Number(getSystemChallengeSettings(db).finalSecondBonus ?? 50),
          Number(getSystemChallengeSettings(db).maxScore ?? 1000)
        ),
        formulaLatex: q.formula_latex ? String(q.formula_latex) : undefined,
        explanation: String(q.explanation),
        stepByStep: JSON.parse(String(q.step_by_step_json || '[]')),
        timeSpentSeconds: submitted?.timeSpentSeconds ?? 0,
      });
    }

    const scoreEval = calculateTimedChallengeScore(
      statuses,
      reviewItems.map((item) => item.timeSpentSeconds),
      Number(session.timer_seconds),
      Number(getSystemChallengeSettings(db).baseMaxScore ?? 950),
      Number(getSystemChallengeSettings(db).finalSecondBonus ?? 50),
      Number(getSystemChallengeSettings(db).maxScore ?? 1000)
    );
    const coinEligibleChallenge =
      Number(session.is_daily) === 1 ||
      ['physics_quiz', 'equation_challenge', 'numerical_challenge'].includes(String(session.category));
    const coinsEarned =
      user.role === 'student' && coinEligibleChallenge
        ? scoreEval.correctCount * COINS_PER_CORRECT_ANSWER
        : 0;
    const todayKey = getKolkataDateKey();
    let dailyBonusPoints = 0;
    let dailyChallengeId: number | null = null;

    db.exec('BEGIN IMMEDIATE');
    try {
      // Re-verify inside transaction to block concurrent duplicate submissions
      const lockCheck = db
        .prepare('SELECT status FROM challenge_sessions WHERE id = ?')
        .get(sessionId) as { status: string };
      if (lockCheck.status !== 'in_progress') {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Challenge already submitted.' });
>>>>>>> 4de4f6f (Updated Physics Arena project)
        return;
      }

      const settings = await getSystemChallengeSettings(db);
      const baseMaxScore = Number(settings.baseMaxScore ?? 950);
      const finalSecondBonus = Number(settings.finalSecondBonus ?? 50);
      const maxScore = Number(settings.maxScore ?? 1000);

      const questionIds = JSON.parse(String(session.question_ids_json)) as number[];
      const answerMap = new Map<
        number,
        { selectedAnswer: string; selectedUnit?: string; timeSpentSeconds: number }
      >();
      for (const a of answers ?? []) {
        if (!answerMap.has(Number(a.questionId))) {
          answerMap.set(Number(a.questionId), {
            selectedAnswer: String(a.selectedAnswer ?? '').trim(),
            selectedUnit: a.selectedUnit ? String(a.selectedUnit).trim() : undefined,
            timeSpentSeconds: Math.max(
              0,
              Math.min(Number(session.timer_seconds), Number(a.timeSpentSeconds ?? 0))
            ),
          });
        }
      }

      const startedMs = new Date(String(session.started_at)).getTime();
      const serverElapsed = Number.isFinite(startedMs)
        ? Math.max(1, Math.round((Date.now() - startedMs) / 1000))
        : questionIds.length * Number(session.timer_seconds);
      const maxPossibleSeconds = questionIds.length * Number(session.timer_seconds) + 15;
      const validatedTimeTaken = Math.min(serverElapsed, maxPossibleSeconds);

      const questionRows = questionIds.length
        ? await db.query<Record<string, unknown>>(
            `SELECT * FROM questions WHERE id IN (${questionIds.map((_, i) => `$${i + 1}`).join(',')})`,
            questionIds
          )
        : [];
      const questionById = new Map<number, Record<string, unknown>>(
        questionRows.map((q) => [Number(q.id), q])
      );

      const statuses: Array<'correct' | 'wrong' | 'unanswered'> = [];
      const reviewItems: Array<{
        questionId: number;
        prompt: string;
        category: ChallengeCategory;
        selectedAnswer: string;
        correctAnswer: string;
        answerStatus: 'correct' | 'wrong' | 'unanswered';
        pointsEarned: number;
        formulaLatex?: string;
        explanation: string;
        stepByStep?: string[];
        timeSpentSeconds: number;
      }> = [];

      for (const qId of questionIds) {
        const q = questionById.get(qId);
        if (!q) continue;
        const submitted = answerMap.get(qId);
        const selectedRaw = submitted?.selectedAnswer ?? '';
        const qCat = q.category as ChallengeCategory;
        const expected = String(q.correct_answer);

        const status = evaluateChallengeAnswer({
          category: qCat,
          submittedAnswer: selectedRaw,
          submittedUnit: submitted?.selectedUnit,
          correctAnswer: expected,
          expectedUnit: q.expected_unit ? String(q.expected_unit) : '',
          numericalTolerance: Number(q.numerical_tolerance ?? 2),
        });

        statuses.push(status);
        reviewItems.push({
          questionId: qId,
          prompt: String(q.prompt),
          category: qCat,
          selectedAnswer:
            qCat === 'numerical_challenge' && selectedRaw && submitted?.selectedUnit
              ? `${selectedRaw} ${submitted.selectedUnit}`
              : selectedRaw || 'Not Answered',
          correctAnswer:
            qCat === 'numerical_challenge' && q.expected_unit
              ? `${expected} ${String(q.expected_unit)}`
              : expected,
          answerStatus: status,
          pointsEarned: getTimedAnswerPoints(
            status,
            submitted?.timeSpentSeconds ?? Number(session.timer_seconds),
            Number(session.timer_seconds),
            baseMaxScore,
            finalSecondBonus,
            maxScore
          ),
          formulaLatex: q.formula_latex ? String(q.formula_latex) : undefined,
          explanation: String(q.explanation),
          stepByStep: JSON.parse(String(q.step_by_step_json || '[]')),
          timeSpentSeconds: submitted?.timeSpentSeconds ?? 0,
        });
      }

      const scoreEval = calculateTimedChallengeScore(
        statuses,
        reviewItems.map((item) => item.timeSpentSeconds),
        Number(session.timer_seconds),
        baseMaxScore,
        finalSecondBonus,
        maxScore
      );
      const todayKey = getKolkataDateKey();

      const txResult = await db.transaction(async (tx) => {
        const lockCheck = await tx.queryOne<{ status: string }>(
          'SELECT status FROM challenge_sessions WHERE id = $1 FOR UPDATE',
          [sessionId]
        );
        if (!lockCheck || lockCheck.status !== 'in_progress') {
          return { conflict: true as const };
        }

<<<<<<< HEAD
        let dailyBonusPoints = 0;
        let dailyChallengeId: number | null = null;
=======
        db.prepare(
          `UPDATE student_profiles
           SET total_points = ?, current_streak = ?, longest_streak = ?, last_active_date = ?,
               total_challenges = ?, total_correct = ?, total_answered = ?, coins = coins + ?
           WHERE user_id = ?`
        ).run(
          newTotalPoints,
          streakInfo.newStreak,
          newLongestStreak,
          todayKey,
          newChallenges,
          newCorrect,
          newAnswered,
          coinsEarned,
          user.id
        );
>>>>>>> 4de4f6f (Updated Physics Arena project)

        if (session.is_daily && session.daily_type) {
          const dailyRow = await tx.queryOne<{ id: number; reward_bonus: number }>(
            `SELECT id, reward_bonus FROM daily_challenges
             WHERE kolkata_date = $1::date AND daily_type = $2`,
            [todayKey, String(session.daily_type)]
          );
          if (dailyRow) {
            const priorReward = await tx.queryOne(
              `SELECT id FROM points_transactions
               WHERE user_id = $1 AND daily_challenge_id = $2 AND kolkata_date = $3::date`,
              [user.id, Number(dailyRow.id), todayKey]
            );
            if (!priorReward && scoreEval.correctCount > 0) {
              dailyBonusPoints = Number(dailyRow.reward_bonus);
              dailyChallengeId = Number(dailyRow.id);
            }
          }
        }

        const totalPointsAwarded = scoreEval.gamificationPoints + dailyBonusPoints;

        await tx.execute(
          `UPDATE challenge_sessions
           SET status = 'completed', submitted_at = CURRENT_TIMESTAMP,
               correct_count = $1, wrong_count = $2, unanswered_count = $3,
               academic_marks = $4, max_academic_marks = $5, points_awarded = $6,
               accuracy_pct = $7, time_taken_seconds = $8
           WHERE id = $9`,
          [
            scoreEval.correctCount,
            scoreEval.wrongCount,
            scoreEval.unansweredCount,
            scoreEval.academicMarks,
            scoreEval.maxAcademicMarks,
            totalPointsAwarded,
            scoreEval.accuracyPct,
            validatedTimeTaken,
            sessionId,
          ]
        );

        for (const item of reviewItems) {
          await tx.execute(
            `INSERT INTO student_answers
               (session_id, question_id, selected_answer, is_correct, answer_status, time_spent_seconds, points_earned)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              sessionId,
              item.questionId,
              item.selectedAnswer,
              item.answerStatus === 'correct' ? 1 : 0,
              item.answerStatus,
              item.timeSpentSeconds,
              item.pointsEarned,
            ]
          );
        }

        await tx.execute(
          `INSERT INTO points_transactions (user_id, session_id, daily_challenge_id, points, reason, kolkata_date)
           VALUES ($1, $2, $3, $4, $5, $6::date)`,
          [
            user.id,
            sessionId,
            dailyChallengeId,
            totalPointsAwarded,
            session.is_daily
              ? `Daily Challenge (${session.daily_type})`
              : `Completed ${session.category}`,
            todayKey,
          ]
        );

        const newlyUnlocked: Array<{ code: string; title: string; description: string }> = [];

        if (user.role === 'student') {
          const sp = await tx.queryOne<Record<string, unknown>>(
            'SELECT * FROM student_profiles WHERE user_id = $1 FOR UPDATE',
            [user.id]
          );
          if (sp) {
            const streakInfo = computeUpdatedStreak(
              sp.last_active_date ? String(sp.last_active_date) : null,
              Number(sp.current_streak ?? 0),
              todayKey
            );
            const newTotalPoints = Number(sp.total_points ?? 0) + totalPointsAwarded;
            const newChallenges = Number(sp.total_challenges ?? 0) + 1;
            const newCorrect = Number(sp.total_correct ?? 0) + scoreEval.correctCount;
            const newAnswered =
              Number(sp.total_answered ?? 0) + scoreEval.correctCount + scoreEval.wrongCount;
            const newLongestStreak = Math.max(
              Number(sp.longest_streak ?? 0),
              streakInfo.newStreak
            );

            await tx.execute(
              `UPDATE student_profiles
               SET total_points = $1, current_streak = $2, longest_streak = $3,
                   last_active_date = $4::date, total_challenges = $5,
                   total_correct = $6, total_answered = $7
               WHERE user_id = $8`,
              [
                newTotalPoints,
                streakInfo.newStreak,
                newLongestStreak,
                todayKey,
                newChallenges,
                newCorrect,
                newAnswered,
                user.id,
              ]
            );

            const allAch = await tx.query<Record<string, unknown>>('SELECT * FROM achievements');
            const ownedAchRows = await tx.query<{ achievement_id: number }>(
              'SELECT achievement_id FROM student_achievements WHERE user_id = $1',
              [user.id]
            );
            const ownedAch = new Set(ownedAchRows.map((r) => Number(r.achievement_id)));
            for (const ach of allAch) {
              const achId = Number(ach.id);
              if (ownedAch.has(achId)) continue;
              const tType = String(ach.threshold_type);
              const tVal = Number(ach.threshold_value);
              const qualifies =
                (tType === 'challenges' && newChallenges >= tVal) ||
                (tType === 'streak' && streakInfo.newStreak >= tVal) ||
                (tType === 'points' && newTotalPoints >= tVal) ||
                (tType === 'accuracy' && scoreEval.accuracyPct >= tVal);
              if (qualifies) {
                await tx.execute(
                  `INSERT INTO student_achievements (user_id, achievement_id)
                   VALUES ($1, $2)
                   ON CONFLICT (user_id, achievement_id) DO NOTHING`,
                  [user.id, achId]
                );
                newlyUnlocked.push({
                  code: String(ach.code),
                  title: String(ach.title),
                  description: String(ach.description),
                });
              }
            }
          }
        }

        return {
          conflict: false as const,
          totalPointsAwarded,
          dailyBonusPoints,
          newlyUnlocked,
        };
      });

      if (txResult.conflict) {
        res.status(409).json({ error: 'Challenge already submitted.' });
        return;
      }

      res.json({
        sessionId,
        category: session.category as ChallengeCategory,
        academicYearName: String(session.year_name),
        unitName: String(session.unit_name),
        difficulty: String(session.difficulty),
        questionCount: questionIds.length,
        correctCount: scoreEval.correctCount,
        wrongCount: scoreEval.wrongCount,
        unansweredCount: scoreEval.unansweredCount,
        academicMarks: scoreEval.academicMarks,
        maxAcademicMarks: scoreEval.maxAcademicMarks,
<<<<<<< HEAD
        pointsAwarded: txResult.totalPointsAwarded,
        dailyBonusPoints: txResult.dailyBonusPoints,
=======
        pointsAwarded: totalPointsAwarded,
        coinsEarned,
        dailyBonusPoints,
>>>>>>> 4de4f6f (Updated Physics Arena project)
        accuracyPct: scoreEval.accuracyPct,
        timeTakenSeconds: validatedTimeTaken,
        newlyUnlockedAchievements: txResult.newlyUnlocked,
        answers: reviewItems,
      });
    })
  );

  // ==================== LEADERBOARD ====================
  app.get(
    '/api/leaderboards',
    requireAuth,
    asyncRoute(async (req, res) => {
      const scope = String(req.query.scope || 'college') as
        | 'college'
        | 'year'
        | 'unit'
        | 'weekly'
        | 'monthly';
      const academicYearId = req.query.academicYearId ? Number(req.query.academicYearId) : undefined;
      const unitId = req.query.unitId ? Number(req.query.unitId) : undefined;

      const entries = await queryLeaderboard(db, {
        scope,
        academicYearId,
        unitId,
        currentUserId: req.authUser!.id,
      });
      res.json({ scope, entries });
    })
  );

  // ==================== REPORTS & EXPORTS ====================
  app.get(
    '/api/reports/data',
    requireAuth,
    asyncRoute(async (req, res) => {
      const rows = await queryFilteredReports(db, req.authUser!, req.query as Record<string, string>);
      const charts = buildReportCharts(rows);
      res.json({ rows, charts });
    })
  );

  app.get(
    '/api/reports/export',
    requireAuth,
    asyncRoute(async (req, res) => {
      const format = String(req.query.format || 'csv').toLowerCase();
      const rows = await queryFilteredReports(db, req.authUser!, req.query as Record<string, string>);

      if (format === 'csv') {
        const headers = [
          'Student Name',
          'Register No',
          'College User ID',
          'Academic Year',
          'Category',
          'Physics Unit',
          'Difficulty',
          'Challenge Date',
          'Time Taken (s)',
          'Questions',
          'Correct',
          'Wrong',
          'Unanswered',
          'Academic Marks',
          'Total Points',
          'Accuracy %',
        ];
        const csvLines = [
          headers.join(','),
          ...rows.map((r) =>
            [
              csvEscape(r.studentName),
              csvEscape(r.registerNumber),
              csvEscape(r.userCode),
              csvEscape(r.academicYearName),
              csvEscape(r.category),
              csvEscape(r.unitName),
              csvEscape(r.difficulty),
              csvEscape(r.challengeDate),
              r.timeTakenSeconds,
              r.questionCount,
              r.correctCount,
              r.wrongCount,
              r.unansweredCount,
              `${r.academicMarks}/${r.maxAcademicMarks}`,
              r.pointsAwarded,
              r.accuracyPct,
            ].join(',')
          ),
        ];
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="physics_arena_report.csv"');
        res.send(csvLines.join('\n'));
        return;
      }

      if (format === 'xlsx') {
        const worksheetData = rows.map((r) => ({
          'Student Name': r.studentName,
          'Register Number': r.registerNumber,
          'College User ID': r.userCode,
          'Academic Year': r.academicYearName,
          'Challenge Category': r.category,
          'Physics Unit': r.unitName,
          Difficulty: r.difficulty,
          'Challenge Date': r.challengeDate,
          'Start Time': r.startedAt,
          'End Time': r.submittedAt,
          'Time Taken (s)': r.timeTakenSeconds,
          Questions: r.questionCount,
          Correct: r.correctCount,
          Wrong: r.wrongCount,
          Unanswered: r.unansweredCount,
          'Academic Marks': `${r.academicMarks}/${r.maxAcademicMarks}`,
          'Total Points': r.pointsAwarded,
          'Accuracy %': r.accuracyPct,
        }));
        const wb = XLSX.utils.book_new();
        const ws = XLSX.utils.json_to_sheet(worksheetData);
        XLSX.utils.book_append_sheet(wb, ws, 'Student Reports');
        const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        res.setHeader('Content-Disposition', 'attachment; filename="physics_arena_report.xlsx"');
        res.send(buf);
        return;
      }

      if (format === 'pdf') {
        const doc = new jsPDF({ orientation: 'landscape' });
        doc.setFontSize(16);
        doc.text('PHYSICS ARENA — Department Student Performance Report', 14, 16);
        doc.setFontSize(10);
        doc.text(
          `Generated: ${new Date().toISOString().slice(0, 19)} UTC · Total Records: ${rows.length}`,
          14,
          23
        );

        autoTable(doc, {
          startY: 28,
          head: [
            ['Student', 'Reg No', 'ID', 'Year', 'Category', 'Unit', 'Date', 'Marks', 'Points', 'Accuracy'],
          ],
          body: rows.map((r) => [
            r.studentName,
            r.registerNumber,
            r.userCode,
            r.academicYearName,
            r.category,
            r.unitName,
            r.challengeDate,
            `${r.academicMarks}/${r.maxAcademicMarks}`,
            String(r.pointsAwarded),
            `${r.accuracyPct}%`,
          ]),
          styles: { fontSize: 8 },
          headStyles: { fillColor: [15, 23, 42] },
        });

        const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'attachment; filename="physics_arena_report.pdf"');
        res.send(pdfBuffer);
        return;
      }

      res.status(400).json({ error: 'Supported export formats: csv, xlsx, pdf.' });
    })
  );

  // ==================== DOCUMENT UPLOAD & QUESTION BANK (FACULTY + ADMIN) ====================
  app.post(
    '/api/documents/upload',
    requireAuth,
    requireRole(['admin', 'faculty']),
    upload.single('file'),
    asyncRoute(async (req, res: Response) => {
      const file = req.file;
      const { academicYearId, unitId, category, difficulty, rawTextOverride } = req.body as {
        academicYearId: string;
        unitId: string;
        category: ChallengeCategory;
        difficulty: Exclude<Difficulty, 'mixed'>;
        rawTextOverride?: string;
      };
      const selectedYearId = Number(academicYearId);
      const selectedUnitId = Number(unitId);
      const validCategories: ChallengeCategory[] = [
        'physics_quiz',
        'equation_challenge',
        'numerical_challenge',
        'true_false',
        'match_formula',
        'abbreviation',
      ];
      const validDifficulties = ['easy', 'medium', 'difficult'];
      if (
        !Number.isInteger(selectedYearId) ||
        selectedYearId <= 0 ||
        !Number.isInteger(selectedUnitId) ||
        selectedUnitId <= 0 ||
        !validCategories.includes(category) ||
        !validDifficulties.includes(difficulty)
      ) {
        res.status(400).json({
          error: 'Select a valid academic year, physics unit, category, and difficulty.',
        });
        return;
      }
      if (!(await db.queryOne('SELECT 1 FROM academic_years WHERE id = $1', [selectedYearId]))) {
        res.status(400).json({ error: 'The selected academic year does not exist.' });
        return;
      }
      if (
        !(await db.queryOne(
          'SELECT 1 FROM physics_units WHERE id = $1 AND academic_year_id = $2',
          [selectedUnitId, selectedYearId]
        ))
      ) {
        res.status(400).json({
          error: 'Select a physics unit that belongs to the selected academic year.',
        });
        return;
      }

      let extractedText = '';
      let questions: ParsedDocumentQuestion[] = [];
      let ocrNote: string | undefined;
      let filename = 'manual_paste.txt';
      let ext = '.txt';

      if (file) {
        const validation = validateUploadFile(file.originalname, file.size);
        if (!validation.ok) {
          res.status(400).json({ error: validation.error });
          return;
        }
        filename = file.originalname;
        ext = validation.ext;
        try {
          const result = await extractQuestionsFromBuffer({
            buffer: file.buffer,
            filename,
            category,
            difficulty,
          });
          extractedText = result.extractedText;
          questions = result.questions;
          ocrNote = result.ocrNote;
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Document extraction failed.';
          res.status(422).json({ error: `Document could not be read: ${message}` });
          return;
        }
      } else if (rawTextOverride && rawTextOverride.trim()) {
        const result = await extractQuestionsFromBuffer({
          buffer: Buffer.from(rawTextOverride, 'utf8'),
          filename: 'pasted_questions.txt',
          category,
          difficulty,
        });
        extractedText = result.extractedText;
        questions = result.questions;
      } else {
        res.status(400).json({
          error: 'Please select a .docx, .pdf, .xlsx, .csv, or .txt file to parse.',
        });
        return;
      }

      let importId: number;
      try {
        importId = await db.transaction(async (tx) => {
          const createdId = await tx.insertReturningId(
            `INSERT INTO document_imports (
               filename, file_type, academic_year_id, unit_id, category, difficulty,
               uploaded_by, extracted_count, status, raw_preview_json
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'draft', $9)
             RETURNING id`,
            [
              filename,
              ext,
              selectedYearId,
              selectedUnitId,
              category,
              difficulty,
              req.authUser!.id,
              questions.length,
              JSON.stringify(questions),
            ]
          );
          await writeAuditLog(tx, {
            userId: req.authUser!.id,
            action: 'DOCUMENT_PARSED',
            entityType: 'document_import',
            entityId: createdId,
            details: `Extracted ${questions.length} candidate questions from ${filename}`,
            ipAddress: req.ip,
          });
          return createdId;
        });
      } catch (error) {
        console.error('Unable to save document import record:', error);
        res.status(500).json({
          error: 'The document was extracted, but its import record could not be saved.',
        });
        return;
      }

      res.json({
        importId,
        filename,
        extractedText: extractedText.slice(0, 2000),
        ocrNote,
        questions,
      });
    })
  );

  app.get(
    '/api/documents',
    requireAuth,
    requireRole(['admin', 'faculty']),
    asyncRoute(async (req, res) => {
      const user = req.authUser!;
      const rows =
        user.role === 'admin'
          ? await db.query<Record<string, unknown>>(
              `SELECT di.*, u.name AS uploader_name, ay.name AS year_name, pu.name AS unit_name
               FROM document_imports di
               JOIN users u ON u.id = di.uploaded_by
               JOIN academic_years ay ON ay.id = di.academic_year_id
               JOIN physics_units pu ON pu.id = di.unit_id
               ORDER BY di.id DESC LIMIT 30`
            )
          : await db.query<Record<string, unknown>>(
              `SELECT di.*, u.name AS uploader_name, ay.name AS year_name, pu.name AS unit_name
               FROM document_imports di
               JOIN users u ON u.id = di.uploaded_by
               JOIN academic_years ay ON ay.id = di.academic_year_id
               JOIN physics_units pu ON pu.id = di.unit_id
               WHERE di.uploaded_by = $1
               ORDER BY di.id DESC LIMIT 30`,
              [user.id]
            );

      res.json({
        imports: rows.map((r) => ({
          id: Number(r.id),
          filename: String(r.filename),
          fileType: String(r.file_type),
          academicYearId: Number(r.academic_year_id),
          unitId: Number(r.unit_id),
          yearName: String(r.year_name),
          unitName: String(r.unit_name),
          category: String(r.category),
          difficulty: String(r.difficulty),
          uploaderName: String(r.uploader_name),
          extractedCount: Number(r.extracted_count),
          status: String(r.status),
          questions: JSON.parse(String(r.raw_preview_json || '[]')),
          createdAt: String(r.created_at),
        })),
      });
    })
  );

  app.post(
    '/api/documents/:importId/commit',
    requireAuth,
    requireRole(['admin', 'faculty']),
    asyncRoute(async (req, res) => {
      const importId = Number(req.params.importId);
      const { questions, targetStatus } = req.body as {
        questions: ParsedDocumentQuestion[];
        targetStatus: 'draft' | 'pending_approval' | 'published';
      };
      const user = req.authUser!;

      const safeStatus =
        user.role === 'admin'
          ? targetStatus
          : targetStatus === 'published'
          ? 'pending_approval'
          : targetStatus;

      const imp = await db.queryOne<Record<string, unknown>>(
        'SELECT * FROM document_imports WHERE id = $1',
        [importId]
      );
      if (!imp) {
        res.status(404).json({ error: 'Document import record not found.' });
        return;
      }

      const validQuestions = (questions ?? []).filter(
        (q) => q.prompt?.trim() && q.correctAnswer?.trim()
      );
      if (validQuestions.length === 0) {
        res.status(400).json({ error: 'No valid questions selected for saving.' });
        return;
      }

      const outcome = await db.transaction(async (tx) => {
        let inserted = 0;
        let skippedDuplicates = 0;
        for (const q of validQuestions) {
          const questionCategory = q.category || String(imp.category);
          const optionsJson = JSON.stringify(q.options ?? []);
          const existing = await tx.queryOne<{ correct_answer: string; options_json: string }>(
            `SELECT correct_answer, options_json
             FROM questions
             WHERE unit_id = $1 AND category = $2 AND prompt = $3`,
            [Number(imp.unit_id), questionCategory, q.prompt.trim()]
          );
          if (existing) {
            if (
              existing.correct_answer !== q.correctAnswer.trim() ||
              existing.options_json !== optionsJson
            ) {
              throw new ConflictError(
                `A question with the same wording already exists with different answers: ${q.prompt.trim()}`
              );
            }
            skippedDuplicates += 1;
            continue;
          }
          await tx.execute(
            `INSERT INTO questions (
               academic_year_id, unit_id, category, difficulty, prompt, formula_latex,
               correct_answer, numerical_tolerance, expected_unit, options_json,
               explanation, step_by_step_json, status, created_by, approved_by
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
            [
              Number(imp.academic_year_id),
              Number(imp.unit_id),
              questionCategory,
              q.difficulty || String(imp.difficulty),
              q.prompt.trim(),
              q.formulaLatex?.trim() || null,
              q.correctAnswer.trim(),
              q.numericalTolerance ?? 2.0,
              q.expectedUnit?.trim() || null,
              optionsJson,
              q.explanation?.trim() || 'Verified Physics Department item.',
              JSON.stringify(q.stepByStep ?? []),
              safeStatus,
              user.id,
              safeStatus === 'published' ? user.id : null,
            ]
          );
          inserted += 1;
        }

        await tx.execute(
          'UPDATE document_imports SET status = $1, raw_preview_json = $2 WHERE id = $3',
          [safeStatus, JSON.stringify(validQuestions), importId]
        );

        await writeAuditLog(tx, {
          userId: user.id,
          action: 'DOCUMENT_QUESTIONS_SAVED',
          entityType: 'document_import',
          entityId: importId,
          details: `Saved ${inserted} questions as ${safeStatus}; skipped ${skippedDuplicates} duplicates`,
          ipAddress: req.ip,
        });
        return { inserted, skippedDuplicates };
      }).catch((err) => {
        if (err instanceof ConflictError) {
          res.status(409).json({ error: err.message });
          return null;
        }
        throw err;
      });

      if (outcome) {
        res.json({ ok: true, ...outcome, status: safeStatus });
      }
    })
  );

  // ==================== QUESTIONS MANAGEMENT (FACULTY + ADMIN) ====================
  app.get(
    '/api/questions',
    requireAuth,
    requireRole(['admin', 'faculty']),
    asyncRoute(async (req: AuthenticatedRequest, res) => {
      const category = req.query.category ? String(req.query.category) : '';
      const academicYearId = req.query.academicYearId ? Number(req.query.academicYearId) : 0;
      const unitId = req.query.unitId ? Number(req.query.unitId) : 0;
      const status = req.query.status ? String(req.query.status) : '';

      const clauses: string[] = [];
      const params: SqlParam[] = [];
      const push = (val: SqlParam) => {
        params.push(val);
        return `$${params.length}`;
      };
      if (category) clauses.push(`q.category = ${push(category)}`);
      if (academicYearId) clauses.push(`q.academic_year_id = ${push(academicYearId)}`);
      if (unitId) clauses.push(`q.unit_id = ${push(unitId)}`);
      if (status) clauses.push(`q.status = ${push(status)}`);

      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const rows = await db.query<Record<string, unknown>>(
        `SELECT q.*, ay.name AS academic_year_name, pu.name AS unit_name, u.name AS creator_name
         FROM questions q
         JOIN academic_years ay ON ay.id = q.academic_year_id
         JOIN physics_units pu ON pu.id = q.unit_id
         LEFT JOIN users u ON u.id = q.created_by
         ${where}
         ORDER BY q.id DESC
         LIMIT 200`,
        params
      );

      res.json({ questions: rows.map(mapQuestionAdmin) });
    })
  );

  app.post(
    '/api/questions',
    requireAuth,
    requireRole(['admin', 'faculty']),
    asyncRoute(async (req, res) => {
      const user = req.authUser!;
      const body = req.body as Record<string, unknown>;
      const status =
        user.role === 'admin'
          ? (body.status as string) || 'published'
          : body.status === 'pending_approval'
          ? 'pending_approval'
          : 'draft';

      if (
        !body.prompt ||
        !body.correctAnswer ||
        !body.academicYearId ||
        !body.unitId ||
        !body.category
      ) {
        res.status(400).json({
          error: 'Prompt, correct answer, academic year, unit, and category are required.',
        });
        return;
      }

      const id = await db.insertReturningId(
        `INSERT INTO questions (
          academic_year_id, unit_id, category, difficulty, subtype, prompt, formula_latex,
          given_values_json, required_quantity, correct_answer, numerical_tolerance, expected_unit,
          options_json, pairs_json, explanation, step_by_step_json, image_url, status, created_by, approved_by
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
          $11, $12, $13, $14, $15, $16, $17, $18, $19, $20
        )
        RETURNING id`,
        [
          Number(body.academicYearId),
          Number(body.unitId),
          String(body.category),
          String(body.difficulty || 'medium'),
          body.subtype ? String(body.subtype) : null,
          String(body.prompt).trim(),
          body.formulaLatex ? String(body.formulaLatex).trim() : null,
          JSON.stringify(body.givenValues ?? []),
          body.requiredQuantity ? String(body.requiredQuantity) : null,
          String(body.correctAnswer).trim(),
          Number(body.numericalTolerance ?? 2.0),
          body.expectedUnit ? String(body.expectedUnit) : null,
          JSON.stringify(body.options ?? []),
          JSON.stringify(body.pairs ?? []),
          String(body.explanation || 'Department Physics solution.'),
          JSON.stringify(body.stepByStep ?? []),
          body.imageUrl ? String(body.imageUrl) : null,
          status,
          user.id,
          status === 'published' ? user.id : null,
        ]
      );

      await writeAuditLog(db, {
        userId: user.id,
        action: 'QUESTION_CREATED',
        entityType: 'question',
        entityId: id,
        details: `Created ${body.category} question (${status})`,
        ipAddress: req.ip,
      });
      res.json({ ok: true, id, status });
    })
  );

  app.put(
    '/api/questions/:id',
    requireAuth,
    requireRole(['admin', 'faculty']),
    asyncRoute(async (req, res) => {
      const qId = Number(req.params.id);
      const user = req.authUser!;
      const body = req.body as Record<string, unknown>;
      const existing = await db.queryOne<Record<string, unknown>>(
        'SELECT * FROM questions WHERE id = $1',
        [qId]
      );
      if (!existing) {
        res.status(404).json({ error: 'Question not found.' });
        return;
      }

      const nextStatus =
        user.role === 'admin'
          ? String(body.status || existing.status)
          : body.status === 'pending_approval'
          ? 'pending_approval'
          : 'draft';

      await db.execute(
        `UPDATE questions
         SET academic_year_id = $1, unit_id = $2, category = $3, difficulty = $4, prompt = $5,
             formula_latex = $6, correct_answer = $7, numerical_tolerance = $8, expected_unit = $9,
             options_json = $10, pairs_json = $11, explanation = $12, step_by_step_json = $13,
             status = $14, approved_by = $15
         WHERE id = $16`,
        [
          Number(body.academicYearId ?? existing.academic_year_id),
          Number(body.unitId ?? existing.unit_id),
          String(body.category ?? existing.category),
          String(body.difficulty ?? existing.difficulty),
          String(body.prompt ?? existing.prompt),
          body.formulaLatex !== undefined
            ? String(body.formulaLatex || '')
            : (existing.formula_latex as string | null),
          String(body.correctAnswer ?? existing.correct_answer),
          Number(body.numericalTolerance ?? existing.numerical_tolerance ?? 2),
          body.expectedUnit !== undefined
            ? String(body.expectedUnit || '')
            : (existing.expected_unit as string | null),
          body.options !== undefined
            ? JSON.stringify(body.options)
            : String(existing.options_json ?? '[]'),
          body.pairs !== undefined
            ? JSON.stringify(body.pairs)
            : String(existing.pairs_json ?? '[]'),
          String(body.explanation ?? existing.explanation),
          body.stepByStep !== undefined
            ? JSON.stringify(body.stepByStep)
            : String(existing.step_by_step_json ?? '[]'),
          nextStatus,
          nextStatus === 'published' && user.role === 'admin'
            ? user.id
            : (existing.approved_by as number | null),
          qId,
        ]
      );

      res.json({ ok: true });
    })
  );

  app.delete(
    '/api/questions/:id',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (req, res) => {
      const qId = Number(req.params.id);
      await db.execute('DELETE FROM questions WHERE id = $1', [qId]);
      await writeAuditLog(db, {
        userId: req.authUser!.id,
        action: 'QUESTION_DELETED',
        entityType: 'question',
        entityId: qId,
        ipAddress: req.ip,
      });
      res.json({ ok: true });
    })
  );

  // ==================== FACULTY PORTAL ====================
  app.get(
    '/api/faculty/overview',
    requireAuth,
    requireRole(['faculty', 'admin']),
    asyncRoute(async (req, res) => {
      const user = req.authUser!;
      const draftRow = await db.queryOne<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM questions WHERE created_by = $1 AND status != 'published'`,
        [user.id]
      );
      const pubRow = await db.queryOne<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM questions WHERE created_by = $1 AND status = 'published'`,
        [user.id]
      );

      res.json({
        assignedYearIds: user.assignedYearIds ?? [],
        assignedUnitIds: user.assignedUnitIds ?? [],
        draftCount: Number(draftRow?.cnt ?? 0),
        publishedCount: Number(pubRow?.cnt ?? 0),
      });
    })
  );

  // ==================== ADMIN PORTAL ====================
  app.get(
    '/api/admin/overview',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (_req, res) => {
      const todayKey = getKolkataDateKey();
      const [
        totalStudentsRow,
        activeTodayRow,
        totalChallengesRow,
        totalQuestionsRow,
        pendingApprovalsRow,
        avgMarksRow,
        topStudents,
        unitPerf,
        dailyParticipation,
      ] = await Promise.all([
        db.queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM users WHERE role = 'student' AND is_active = 1`
        ),
        db.queryOne<{ cnt: number }>(
          `SELECT COUNT(DISTINCT user_id) AS cnt FROM points_transactions WHERE kolkata_date = $1::date`,
          [todayKey]
        ),
        db.queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM challenge_sessions WHERE status = 'completed'`
        ),
        db.queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM questions WHERE status = 'published'`
        ),
        db.queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM questions WHERE status = 'pending_approval'`
        ),
        db.queryOne<{ avg_acc: number; sum_pts: number }>(
          `SELECT COALESCE(AVG(accuracy_pct), 0) AS avg_acc,
                  COALESCE(SUM(points_awarded), 0) AS sum_pts
           FROM challenge_sessions WHERE status = 'completed'`
        ),
        queryLeaderboard(db, { scope: 'college' }),
        db.query(
          `SELECT pu.name AS unit_name, ay.code AS year_code,
                  COUNT(cs.id) AS attempts,
                  COALESCE(ROUND(AVG(cs.accuracy_pct)::numeric, 1), 0) AS avg_accuracy
           FROM physics_units pu
           JOIN academic_years ay ON ay.id = pu.academic_year_id
           LEFT JOIN challenge_sessions cs ON cs.unit_id = pu.id AND cs.status = 'completed'
           GROUP BY pu.id, pu.name, ay.code, pu.academic_year_id, pu.unit_number
           ORDER BY pu.academic_year_id, pu.unit_number`
        ),
        db.query(
          `SELECT pt.kolkata_date,
                  COUNT(DISTINCT pt.user_id) AS active_students,
                  SUM(pt.points) AS total_points
           FROM points_transactions pt
           GROUP BY pt.kolkata_date
           ORDER BY pt.kolkata_date DESC
           LIMIT 7`
        ),
      ]);

      res.json({
        stats: {
          totalStudents: Number(totalStudentsRow?.cnt ?? 0),
          activeToday: Number(activeTodayRow?.cnt ?? 0),
          totalChallenges: Number(totalChallengesRow?.cnt ?? 0),
          totalQuestions: Number(totalQuestionsRow?.cnt ?? 0),
          pendingApprovals: Number(pendingApprovalsRow?.cnt ?? 0),
          averageAccuracyPct: Math.round(Number(avgMarksRow?.avg_acc ?? 0) * 10) / 10,
          totalPointsAwarded: Number(avgMarksRow?.sum_pts ?? 0),
        },
        topStudents: topStudents.slice(0, 5),
        unitPerformance: unitPerf,
        dailyParticipation: [...dailyParticipation].reverse(),
      });
    })
  );

  // Student management + bulk import
  app.get(
    '/api/admin/students',
    requireAuth,
    requireRole(['admin', 'faculty']),
    asyncRoute(async (_req, res) => {
      const rows = await db.query(
        `SELECT u.id, u.user_code, u.name, u.email, u.password_changed_at,
                u.must_change_password, u.is_active, u.last_login_at,
                sp.register_number, sp.department, sp.academic_year_id, ay.name AS academic_year_name,
                sp.total_points, sp.current_streak, sp.total_challenges, sp.total_correct, sp.total_answered
         FROM users u
         JOIN student_profiles sp ON sp.user_id = u.id
         JOIN academic_years ay ON ay.id = sp.academic_year_id
         WHERE u.role = 'student'
         ORDER BY sp.total_points DESC`
      );
      res.json({ students: rows });
    })
  );

  app.post(
    '/api/admin/students',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (req, res) => {
      const { userCode, name, email, department, academicYearId, dob, password, mustChangePassword } =
        req.body as {
          userCode: string;
          name?: string;
          email?: string;
          department?: string;
          academicYearId: number;
          dob?: string;
          password?: string;
          mustChangePassword?: boolean;
        };

      const code = (userCode ?? '').trim().toUpperCase();
      if (!isValidAdminManagedUserId(code)) {
        res.status(400).json({
          error: 'User ID must be 4–24 alphanumeric characters (e.g., BU240507).',
        });
        return;
      }

      const initialSecret = (password ?? dob ?? '').trim();
      if (!initialSecret || (!isValidDobFormat(initialSecret) && initialSecret.length < 6)) {
        res.status(400).json({
          error:
            'Provide a valid initial Password (6+ chars) or Date of Birth (DD/MM/YYYY or YYYY-MM-DD).',
        });
        return;
      }

      const targetYear = await db.queryOne<{ id: number; name: string }>(
        'SELECT id, name FROM academic_years WHERE id = $1',
        [Number(academicYearId)]
      );
      if (!targetYear) {
        res.status(400).json({ error: 'Select First Year, Second Year, or Third Year.' });
        return;
      }

      const resolvedName = (name ?? '').trim() || `Student ${code}`;
      const resolvedReg = code;
      const resolvedDepartment = (department ?? '').trim() || null;
      const resolvedEmail = (email ?? '').trim() || `${code.toLowerCase()}@college.edu`;
      const forceChange =
        typeof mustChangePassword === 'boolean' ? (mustChangePassword ? 1 : 0) : 1;

      const secretHash = hashPassword(initialSecret);
      const passwordChangedAt = new Date().toISOString();
      try {
        const uId = await db.transaction(async (tx) => {
          const userId = await tx.insertReturningId(
            `INSERT INTO users (
               user_code, name, email, role, password_hash, must_change_password, password_changed_at
             ) VALUES ($1, $2, $3, 'student', $4, $5, $6::timestamptz)
             RETURNING id`,
            [code, resolvedName, resolvedEmail, secretHash, forceChange, passwordChangedAt]
          );
          await tx.execute(
            `INSERT INTO student_profiles (user_id, register_number, department, academic_year_id, dob_hash)
             VALUES ($1, $2, $3, $4, $5)`,
            [userId, resolvedReg, resolvedDepartment, Number(targetYear.id), secretHash]
          );
          await writeAuditLog(tx, {
            userId: req.authUser!.id,
            action: 'STUDENT_CREATED',
            entityType: 'user',
            entityId: userId,
            details: `Registered student ${code} (${targetYear.name})`,
            ipAddress: req.ip,
          });
          return userId;
        });
        res.json({
          ok: true,
          id: uId,
          userCode: code,
          academicYearName: targetYear.name,
          passwordChangedAt,
        });
      } catch (err) {
        if (isUniqueConstraintError(err, ['user_code', 'register_number'])) {
          res.status(409).json({ error: 'This User ID is already registered.' });
          return;
        }
        throw err;
      }
    })
  );

  app.post(
    '/api/admin/students/:id/reset-password',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id < 1) {
        res.status(400).json({ error: 'Invalid student ID.' });
        return;
      }

      const student = await db.queryOne<{ user_code: string }>(
        `SELECT user_code FROM users WHERE id = $1 AND role = 'student'`,
        [id]
      );
      if (!student) {
        res.status(404).json({ error: 'Student not found.' });
        return;
      }

      const temporaryPassword = crypto.randomBytes(9).toString('base64url');
      const passwordChangedAt = new Date().toISOString();
      await db.execute(
        `UPDATE users
         SET password_hash = $1, password_changed_at = $2::timestamptz, must_change_password = 1
         WHERE id = $3 AND role = 'student'`,
        [hashPassword(temporaryPassword), passwordChangedAt, id]
      );
      await writeAuditLog(db, {
        userId: req.authUser!.id,
        action: 'STUDENT_PASSWORD_RESET',
        entityType: 'user',
        entityId: id,
        details: `Reset password for student ${student.user_code}`,
        ipAddress: req.ip,
      });

      res.json({ ok: true, temporaryPassword, passwordChangedAt });
    })
  );

  app.put(
    '/api/admin/students/:id/year',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (req, res) => {
      const id = Number(req.params.id);
      const { academicYearId } = req.body as { academicYearId?: number };
      const year = await db.queryOne<{ id: number; name: string }>(
        'SELECT id, name FROM academic_years WHERE id = $1',
        [Number(academicYearId)]
      );
      if (!year) {
        res.status(400).json({ error: 'Invalid academic year.' });
        return;
      }
      const result = await db.execute(
        `UPDATE student_profiles SET academic_year_id = $1 WHERE user_id = $2`,
        [Number(year.id), id]
      );
      if (!result.rowCount) {
        res.status(404).json({ error: 'Student profile not found.' });
        return;
      }
      await writeAuditLog(db, {
        userId: req.authUser!.id,
        action: 'STUDENT_YEAR_UPDATED',
        entityType: 'user',
        entityId: id,
        details: `Updated student academic year to ${year.name}`,
        ipAddress: req.ip,
      });
      res.json({ ok: true, academicYearId: Number(year.id), academicYearName: year.name });
    })
  );

  app.post(
    '/api/admin/students/import',
    requireAuth,
    requireRole(['admin']),
    upload.single('file'),
    asyncRoute(async (req, res) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({
          error: 'Upload a CSV or Excel (.xlsx) file containing student records.',
        });
        return;
      }
      const wb = XLSX.read(file.buffer, { type: 'buffer' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

      const years = await db.query<{ id: number; code: string; name: string }>(
        'SELECT id, code, name FROM academic_years'
      );
      const defaultYearId = Number(years[0]?.id ?? 1);

      let imported = 0;
      let skipped = 0;

      for (const r of rows) {
        const code = String(r.user_code || r.UserID || r.college_id || '').trim().toUpperCase();
        const name = String(r.name || r.Name || '').trim();
        const email = String(r.email || r.Email || `${code.toLowerCase()}@college.edu`).trim();
        const regNo = String(r.register_number || r.RegisterNo || code).trim().toUpperCase();
        const dob = String(r.dob || r.DOB || '2006-01-01').trim();
        const yearRaw = String(r.academic_year || r.Year || 'UG1').trim().toUpperCase();
        const matchedYear =
          Number(
            years.find(
              (y) => y.code.toUpperCase() === yearRaw || y.name.toUpperCase() === yearRaw
            )?.id ?? defaultYearId
          );

        if (!isValidCollegeUserId(code) || !name || !isValidDobFormat(dob)) {
          skipped += 1;
          continue;
        }
        try {
          await db.transaction(async (tx) => {
            const dobHash = hashPassword(dob);
            const userId = await tx.insertReturningId(
              `INSERT INTO users (user_code, name, email, role, password_hash, must_change_password)
               VALUES ($1, $2, $3, 'student', $4, 1)
               RETURNING id`,
              [code, name, email, dobHash]
            );
            await tx.execute(
              `INSERT INTO student_profiles (user_id, register_number, academic_year_id, dob_hash)
               VALUES ($1, $2, $3, $4)`,
              [userId, regNo, matchedYear, dobHash]
            );
          });
          imported += 1;
        } catch {
          skipped += 1;
        }
      }

      res.json({ ok: true, imported, skipped });
    })
  );

  app.put(
    '/api/admin/students/:id/toggle-active',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (req, res) => {
      const id = Number(req.params.id);
      await db.execute(
        `UPDATE users SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END
         WHERE id = $1 AND role = 'student'`,
        [id]
      );
      res.json({ ok: true });
    })
  );

  // Academic Year & Unit Configuration
  app.post(
    '/api/admin/years',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (req, res) => {
      const body = req.body as { code?: unknown; name?: unknown; description?: unknown };
      const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const description = typeof body.description === 'string' ? body.description.trim() : '';
      if (!/^[A-Z0-9_-]{2,12}$/.test(code) || !name || name.length > 120 || description.length > 500) {
        res.status(400).json({ error: 'Enter a valid academic year code, name, and description.' });
        return;
      }
      if (await db.queryOne('SELECT 1 FROM academic_years WHERE code = $1', [code])) {
        res.status(409).json({ error: 'An academic year with this code already exists.' });
        return;
      }

      const nextOrderRow = await db.queryOne<{ next_order: number }>(
        'SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order FROM academic_years'
      );
      const sortOrder = Number(nextOrderRow?.next_order ?? 1);
      const id = await db.insertReturningId(
        `INSERT INTO academic_years (code, name, description, sort_order)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [code, name, description, sortOrder]
      );
      await writeAuditLog(db, {
        userId: req.authUser!.id,
        action: 'ACADEMIC_YEAR_CREATED',
        entityType: 'academic_year',
        entityId: id,
        details: `Created academic year ${code} (${name})`,
        ipAddress: req.ip,
      });
      res.status(201).json({ ok: true, id, code, name, description, sortOrder });
    })
  );

  app.post('/api/admin/units', requireAuth, requireRole(['admin']), (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      academicYearId?: unknown;
      unitNumber?: unknown;
      name?: unknown;
      description?: unknown;
      syllabus?: unknown;
    };
    const academicYearId = Number(body.academicYearId);
    const unitNumber = Number(body.unitNumber);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const syllabus = typeof body.syllabus === 'string' ? body.syllabus.trim() : '';
    if (
      !Number.isInteger(academicYearId) ||
      academicYearId <= 0 ||
      !Number.isInteger(unitNumber) ||
      unitNumber < 1 ||
      unitNumber > 5 ||
      !name ||
      name.length > 120 ||
      description.length > 500 ||
      syllabus.length > 4000
    ) {
      res.status(400).json({ error: 'Enter a valid academic year, unit number (1–5), and unit name.' });
      return;
    }
    if (!db.prepare('SELECT 1 FROM academic_years WHERE id = ?').get(academicYearId)) {
      res.status(400).json({ error: 'The selected academic year does not exist.' });
      return;
    }
    if (
      db
        .prepare('SELECT 1 FROM physics_units WHERE academic_year_id = ? AND unit_number = ?')
        .get(academicYearId, unitNumber)
    ) {
      res.status(409).json({ error: `Unit ${unitNumber} already exists for this academic year.` });
      return;
    }

    const result = db
      .prepare(
        `INSERT INTO physics_units (academic_year_id, unit_number, name, description, syllabus)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(academicYearId, unitNumber, name, description, syllabus);
    const id = Number(result.lastInsertRowid);
    writeAuditLog(db, {
      userId: req.authUser!.id,
      action: 'PHYSICS_UNIT_CREATED',
      entityType: 'physics_unit',
      entityId: id,
      details: `Created Unit ${unitNumber}: ${name}`,
      ipAddress: req.ip,
    });
    res.status(201).json({ ok: true, id, academicYearId, unitNumber, name, description, syllabus });
  });

  app.put('/api/admin/years/:id', requireAuth, requireRole(['admin']), (req, res) => {
    const id = Number(req.params.id);
    const { name, description } = req.body as { name: string; description: string };
    db.prepare('UPDATE academic_years SET name = ?, description = ? WHERE id = ?').run(
      name.trim(),
      description.trim(),
      id
    );
    res.json({ ok: true });
  });

  app.post('/api/admin/units', requireAuth, requireRole(['admin']), (req: AuthenticatedRequest, res) => {
    const body = (req.body ?? {}) as { name?: unknown; academicYearId?: unknown };
    if (typeof body.name !== 'string' || !body.name.trim()) {
      res.status(400).json({ error: 'Unit name is required.' });
      return;
    }

    const academicYearId = Number(body.academicYearId);
    if (!Number.isSafeInteger(academicYearId)) {
      res.status(400).json({ error: 'Select a valid academic year.' });
      return;
    }
    const year = db
      .prepare('SELECT id, name FROM academic_years WHERE id = ?')
      .get(academicYearId) as { id: number; name: string } | undefined;
    if (!year) {
      res.status(400).json({ error: 'Select a valid academic year.' });
      return;
    }

    db.exec('BEGIN IMMEDIATE;');
    let transactionStarted = true;
    try {
      const next = db
        .prepare(
          'SELECT COALESCE(MAX(unit_number), 0) + 1 AS unit_number FROM physics_units WHERE academic_year_id = ?'
        )
        .get(year.id) as { unit_number: number };
      const unitNumber = Number(next.unit_number);
      const result = db
        .prepare(
          `INSERT INTO physics_units (
            academic_year_id, unit_number, name, description, syllabus, learning_materials_json
          ) VALUES (?, ?, ?, '', '', '[]')`
        )
        .run(year.id, unitNumber, body.name.trim());
      const id = Number(result.lastInsertRowid);
      writeAuditLog(db, {
        userId: req.authUser!.id,
        action: 'UNIT_CREATED',
        entityType: 'physics_unit',
        entityId: id,
        details: `Created Unit ${unitNumber}: ${body.name.trim()} for ${year.name}`,
        ipAddress: req.ip,
      });
      db.exec('COMMIT;');
      transactionStarted = false;
      res.status(201).json({ ok: true, id, unitNumber, academicYearName: year.name });
    } catch (error) {
      if (transactionStarted) {
        db.exec('ROLLBACK;');
      }
      throw error;
    }
  });

  app.put('/api/admin/units/:id', requireAuth, requireRole(['admin']), (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Select a valid unit.' });
      return;
    }

      const body = (req.body ?? {}) as {
        name?: unknown;
        academicYearId?: unknown;
        description?: unknown;
        syllabus?: unknown;
        learningMaterials?: unknown;
      };
      const existing = await db.queryOne<{ academic_year_id: number; unit_number: number }>(
        'SELECT academic_year_id, unit_number FROM physics_units WHERE id = $1',
        [id]
      );
      if (!existing) {
        res.status(404).json({ error: 'Unit not found.' });
        return;
      }

      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const description = typeof body.description === 'string' ? body.description.trim() : '';
      const syllabus = typeof body.syllabus === 'string' ? body.syllabus.trim() : '';
      const academicYearId =
        body.academicYearId === undefined
          ? Number(existing.academic_year_id)
          : Number(body.academicYearId);
      if (
        !name ||
        name.length > 120 ||
        description.length > 500 ||
        syllabus.length > 4000 ||
        !Number.isSafeInteger(academicYearId) ||
        academicYearId <= 0 ||
        (body.learningMaterials !== undefined && !Array.isArray(body.learningMaterials))
      ) {
        res.status(400).json({
          error: 'Enter a valid unit name, academic year, description, and syllabus.',
        });
        return;
      }
      if (!(await db.queryOne('SELECT 1 FROM academic_years WHERE id = $1', [academicYearId]))) {
        res.status(400).json({ error: 'The selected academic year does not exist.' });
        return;
      }
      if (
        await db.queryOne(
          'SELECT 1 FROM physics_units WHERE academic_year_id = $1 AND unit_number = $2 AND id != $3',
          [academicYearId, Number(existing.unit_number), id]
        )
      ) {
        res.status(409).json({
          error: `Unit ${existing.unit_number} already exists for this academic year.`,
        });
        return;
      }

      await db.transaction(async (tx) => {
        if (academicYearId !== Number(existing.academic_year_id)) {
          await tx.execute('UPDATE questions SET academic_year_id = $1 WHERE unit_id = $2', [
            academicYearId,
            id,
          ]);
          await tx.execute('UPDATE study_materials SET academic_year_id = $1 WHERE unit_id = $2', [
            academicYearId,
            id,
          ]);
          await tx.execute(
            'UPDATE question_import_drafts SET academic_year_id = $1 WHERE unit_id = $2',
            [academicYearId, id]
          );
          await tx.execute('UPDATE document_imports SET academic_year_id = $1 WHERE unit_id = $2', [
            academicYearId,
            id,
          ]);
          await tx.execute(
            'UPDATE challenge_sessions SET academic_year_id = $1 WHERE unit_id = $2',
            [academicYearId, id]
          );
          await tx.execute('UPDATE videos SET academic_year_id = $1 WHERE unit_id = $2', [
            academicYearId,
            id,
          ]);
          await tx.execute(
            'UPDATE ai_generated_questions SET academic_year_id = $1 WHERE unit_id = $2',
            [academicYearId, id]
          );
        }
        await tx.execute(
          `UPDATE physics_units
           SET name = $1, academic_year_id = $2, description = $3, syllabus = $4,
               learning_materials_json = COALESCE($5, learning_materials_json)
           WHERE id = $6`,
          [
            name,
            academicYearId,
            description,
            syllabus,
            body.learningMaterials === undefined ? null : JSON.stringify(body.learningMaterials),
            id,
          ]
        );
        await writeAuditLog(tx, {
          userId: req.authUser!.id,
          action: 'PHYSICS_UNIT_UPDATED',
          entityType: 'physics_unit',
          entityId: id,
          details: `Updated unit ${name} for academic year ${academicYearId}`,
          ipAddress: req.ip,
        });
      });

      res.json({ ok: true });
    })
  );

  app.patch(
    '/api/admin/units/:id/visibility',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (req, res) => {
      const id = Number(req.params.id);
      const isHidden = (req.body as { isHidden?: unknown } | undefined)?.isHidden;
      if (!Number.isSafeInteger(id) || id <= 0 || typeof isHidden !== 'boolean') {
        res.status(400).json({ error: 'Select a valid unit and visibility setting.' });
        return;
      }

      const result = await db.execute(
        'UPDATE physics_units SET is_hidden = $1 WHERE id = $2',
        [isHidden ? 1 : 0, id]
      );
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Unit not found.' });
        return;
      }
      await writeAuditLog(db, {
        userId: req.authUser!.id,
        action: isHidden ? 'PHYSICS_UNIT_HIDDEN' : 'PHYSICS_UNIT_UNHIDDEN',
        entityType: 'physics_unit',
        entityId: id,
        details: `${isHidden ? 'Hidden' : 'Unhid'} physics unit ${id}`,
        ipAddress: req.ip,
      });
      res.json({ ok: true, isHidden });
    })
  );

  app.delete(
    '/api/admin/units/:id',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Select a valid unit.' });
        return;
      }
      const unit = await db.queryOne<{ name: string; unit_number: number }>(
        'SELECT name, unit_number FROM physics_units WHERE id = $1',
        [id]
      );
      if (!unit) {
        res.status(404).json({ error: 'Unit not found.' });
        return;
      }

      const deleted = await db.transaction(async (tx) => {
        await tx.execute('UPDATE challenge_sessions SET unit_id = NULL WHERE unit_id = $1', [id]);
        await tx.execute('DELETE FROM videos WHERE unit_id = $1', [id]);
        await tx.execute('DELETE FROM document_imports WHERE unit_id = $1', [id]);
        const result = await tx.execute('DELETE FROM physics_units WHERE id = $1', [id]);
        if (result.rowCount === 0) return false;
        await writeAuditLog(tx, {
          userId: req.authUser!.id,
          action: 'PHYSICS_UNIT_DELETED',
          entityType: 'physics_unit',
          entityId: id,
          details: `Permanently deleted Unit ${unit.unit_number}: ${unit.name}`,
          ipAddress: req.ip,
        });
        return true;
      });
      if (!deleted) {
        res.status(404).json({ error: 'Unit not found.' });
        return;
      }
      res.json({ ok: true });
    })
  );

  // Videos
  app.get(
    '/api/admin/videos',
    requireAuth,
    asyncRoute(async (_req, res) => {
      const videos = await db.query(
        `SELECT v.*, ay.name AS year_name, pu.name AS unit_name
         FROM videos v
         JOIN academic_years ay ON ay.id = v.academic_year_id
         JOIN physics_units pu ON pu.id = v.unit_id
         ORDER BY v.id DESC`
      );
      res.json({ videos });
    })
  );

  app.post(
    '/api/admin/videos',
    requireAuth,
    requireRole(['admin', 'faculty']),
    asyncRoute(async (req, res) => {
      const { academicYearId, unitId, title, description, durationLabel, videoUrl, topicTag } =
        req.body as Record<string, string>;
      if (!title || !videoUrl) {
        res.status(400).json({ error: 'Title and video URL are required.' });
        return;
      }
      const id = await db.insertReturningId(
        `INSERT INTO videos
           (academic_year_id, unit_id, title, description, duration_label, video_url, topic_tag, created_by, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'draft')
         RETURNING id`,
        [
          Number(academicYearId),
          Number(unitId),
          title.trim(),
          (description || '').trim(),
          (durationLabel || '12:00').trim(),
          videoUrl.trim(),
          (topicTag || 'Physics').trim(),
          req.authUser!.id,
        ]
      );
      res.json({ ok: true, id });
    })
  );

  app.post(
    '/api/admin/videos/:id/status',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (req, res) => {
      const id = Number(req.params.id);
      const { status } = req.body as { status?: string };
      if (!Number.isInteger(id) || id < 1 || (status !== 'draft' && status !== 'published')) {
        res.status(400).json({ error: 'A valid video ID and status are required.' });
        return;
      }
      const result = await db.execute('UPDATE videos SET status = $1 WHERE id = $2', [status, id]);
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Video not found.' });
        return;
      }
      res.json({ ok: true, status });
    })
  );

  app.delete(
    '/api/admin/videos/:id',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (req, res) => {
      await db.execute('DELETE FROM videos WHERE id = $1', [Number(req.params.id)]);
      res.json({ ok: true });
    })
  );

  // Announcements
  app.get(
    '/api/admin/announcements',
    requireAuth,
    asyncRoute(async (_req, res) => {
      const rows = await db.query(
        `SELECT a.*, COALESCE(ay.name, 'All Years') AS target_year_name
         FROM announcements a
         LEFT JOIN academic_years ay ON ay.id = a.target_year_id
         ORDER BY a.id DESC`
      );
      res.json({ announcements: rows });
    })
  );

  app.post(
    '/api/admin/announcements',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (req, res) => {
      const { title, body, targetYearId, priority } = req.body as {
        title: string;
        body: string;
        targetYearId?: number | null;
        priority: 'normal' | 'important';
      };
      if (!title?.trim() || !body?.trim()) {
        res.status(400).json({ error: 'Title and announcement body are required.' });
        return;
      }
      const id = await db.insertReturningId(
        `INSERT INTO announcements (title, body, target_year_id, priority, created_by)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [title.trim(), body.trim(), targetYearId || null, priority || 'normal', req.authUser!.id]
      );
      res.json({ ok: true, id });
    })
  );

  app.delete(
    '/api/admin/announcements/:id',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (req, res) => {
      await db.execute('DELETE FROM announcements WHERE id = $1', [Number(req.params.id)]);
      res.json({ ok: true });
    })
  );

  // Faculty Management
  app.get(
    '/api/admin/faculty',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (_req, res) => {
      const rows = await db.query(
        `SELECT u.id, u.user_code, u.name, u.email, u.is_active,
                fp.department, fp.designation, fp.assigned_year_ids_json, fp.assigned_unit_ids_json
         FROM users u
         JOIN faculty_profiles fp ON fp.user_id = u.id
         WHERE u.role = 'faculty'`
      );
      res.json({ faculty: rows });
    })
  );

  app.post(
    '/api/admin/faculty',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (req, res) => {
      const { userCode, name, email, password, designation, assignedYearIds, assignedUnitIds } =
        req.body as {
          userCode: string;
          name: string;
          email: string;
          password: string;
          designation: string;
          assignedYearIds: number[];
          assignedUnitIds: number[];
        };
      if (!userCode || !name || !email || !password || password.length < 8) {
        res.status(400).json({
          error: 'Faculty code, name, email, and 8+ char password are required.',
        });
        return;
      }
      try {
        const uId = await db.transaction(async (tx) => {
          const userId = await tx.insertReturningId(
            `INSERT INTO users (user_code, name, email, role, password_hash, must_change_password)
             VALUES ($1, $2, $3, 'faculty', $4, 0)
             RETURNING id`,
            [userCode.trim().toUpperCase(), name.trim(), email.trim(), hashPassword(password)]
          );
          await tx.execute(
            `INSERT INTO faculty_profiles (user_id, designation, assigned_year_ids_json, assigned_unit_ids_json)
             VALUES ($1, $2, $3, $4)`,
            [
              userId,
              designation || 'Assistant Professor',
              JSON.stringify(assignedYearIds ?? []),
              JSON.stringify(assignedUnitIds ?? []),
            ]
          );
          return userId;
        });
        res.json({ ok: true, id: uId });
      } catch (err) {
        if (isUniqueConstraintError(err, ['user_code'])) {
          res.status(400).json({ error: 'Faculty ID already exists.' });
          return;
        }
        throw err;
      }
    })
  );

  // Daily Challenges Admin
  app.get(
    '/api/admin/daily-challenges',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (_req, res) => {
      await ensureTodayDailyChallenges(db);
      const rows = await db.query(
        'SELECT * FROM daily_challenges ORDER BY kolkata_date DESC, id DESC LIMIT 20'
      );
      res.json({ dailyChallenges: rows });
    })
  );

  app.post(
    '/api/admin/daily-challenges',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (req, res) => {
      const { kolkataDate, dailyType, title, questionIds, rewardBonus } = req.body as {
        kolkataDate: string;
        dailyType: string;
        title: string;
        questionIds: number[];
        rewardBonus: number;
      };
      await db.execute(
        `INSERT INTO daily_challenges
           (kolkata_date, daily_type, title, question_ids_json, reward_bonus, published_by, is_active)
         VALUES ($1::date, $2, $3, $4, $5, $6, 1)
         ON CONFLICT (kolkata_date, daily_type) DO UPDATE SET
           title = EXCLUDED.title,
           question_ids_json = EXCLUDED.question_ids_json,
           reward_bonus = EXCLUDED.reward_bonus,
           is_active = 1`,
        [
          kolkataDate || getKolkataDateKey(),
          dailyType,
          title,
          JSON.stringify(questionIds),
          Number(rewardBonus || 50),
          req.authUser!.id,
        ]
      );
      res.json({ ok: true });
    })
  );

  // System Settings, Audit Logs, Backup
  app.get(
    '/api/admin/settings',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (_req, res) => {
      const [settings, logs] = await Promise.all([
        getSystemChallengeSettings(db),
        db.query(
          `SELECT al.*, u.user_code, u.name
           FROM audit_logs al
           LEFT JOIN users u ON u.id = al.user_id
           ORDER BY al.id DESC LIMIT 40`
        ),
      ]);
      res.json({ settings, auditLogs: logs });
    })
  );

  app.put(
    '/api/admin/settings',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (req, res) => {
      const body = req.body as Record<string, unknown>;
      const normalized = {
        ...body,
        maxScore: Math.max(1, Number(body.maxScore ?? 1000)),
        baseMaxScore: Math.max(0, Number(body.baseMaxScore ?? 950)),
        finalSecondBonus: Math.max(0, Number(body.finalSecondBonus ?? 50)),
        warningSeconds: Math.max(1, Number(body.warningSeconds ?? 5)),
        wrongPoints: 0,
        unansweredPoints: 0,
      };
      await db.execute(
        `INSERT INTO system_settings (key, value_json, updated_at)
         VALUES ('challenge_defaults', $1, CURRENT_TIMESTAMP)
         ON CONFLICT (key) DO UPDATE SET
           value_json = EXCLUDED.value_json,
           updated_at = CURRENT_TIMESTAMP`,
        [JSON.stringify(normalized)]
      );
      await writeAuditLog(db, {
        userId: req.authUser!.id,
        action: 'SETTINGS_UPDATED',
        entityType: 'system_settings',
        entityId: 'challenge_defaults',
        ipAddress: req.ip,
      });
      res.json({ ok: true, settings: body });
    })
  );

  app.get(
    '/api/admin/backup',
    requireAuth,
    requireRole(['admin']),
    asyncRoute(async (_req, res) => {
      const [
        academicYears,
        physicsUnits,
        questions,
        challengeSessions,
        announcements,
        videos,
      ] = await Promise.all([
        db.query('SELECT * FROM academic_years ORDER BY id'),
        db.query('SELECT * FROM physics_units ORDER BY id'),
        db.query('SELECT * FROM questions ORDER BY id'),
        db.query('SELECT * FROM challenge_sessions ORDER BY id'),
        db.query('SELECT * FROM announcements ORDER BY id'),
        db.query('SELECT * FROM videos ORDER BY id'),
      ]);
      const snapshot = {
        exportedAt: new Date().toISOString(),
        academicYears,
        physicsUnits,
        questions,
        challengeSessions,
        announcements,
        videos,
      };
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', 'attachment; filename="physics_arena_backup.json"');
      res.send(JSON.stringify(snapshot, null, 2));
    })
  );

  // ==================== MULTI-PLATFORM METADATA, DOCS & OFFLINE SYNC ====================
  app.get('/api/meta/platforms', (_req, res) => {
    res.json({
      name: 'PHYSICS ARENA',
      apiVersion: 'v1',
      basePaths: ['/api/v1', '/api'],
      supportedClients: [
        { id: 'web', label: 'Web Browser', status: 'active' },
        { id: 'pwa', label: 'Progressive Web App', status: 'active' },
        { id: 'android', label: 'Android (APK / AAB)', status: 'scaffolded' },
        { id: 'ios', label: 'iOS / iPadOS', status: 'scaffolded' },
        { id: 'desktop', label: 'Windows / macOS / Linux', status: 'scaffolded' },
      ],
      scoring: { correct: 50, wrong: 10, unanswered: 0, negativeMarking: false },
      timezone: 'Asia/Kolkata',
      database: 'supabase-postgres',
    });
  });

  app.get('/api/docs', (_req, res) => {
    res.json({
      openapi: '3.0.3',
      info: { title: 'Physics Arena Unified REST API', version: '1.0.0' },
      servers: [{ url: '/api/v1' }],
      endpoints: [
        'GET /api/v1/auth/admin-status',
        'POST /api/v1/auth/claim-admin',
        'POST /api/v1/auth/login',
        'POST /api/v1/auth/change-password',
        'POST /api/v1/auth/reset-password',
        'GET /api/v1/auth/me',
        'GET /api/v1/academics/overview',
        'GET /api/v1/student/dashboard',
        'POST /api/v1/challenges/start',
        'POST /api/v1/challenges/start-daily',
        'POST /api/v1/challenges/:sessionId/hint',
        'POST /api/v1/challenges/:sessionId/submit',
        'GET /api/v1/offline/pack',
        'POST /api/v1/sync/offline-challenges',
        'GET /api/v1/leaderboards',
        'GET /api/v1/reports/data',
        'GET /api/v1/reports/export',
        'GET /api/v1/faculty/overview',
        'GET /api/v1/admin/overview',
        'POST /api/v1/admin/students/:id/reset-password',
        'POST /api/v1/admin/units',
        'PUT /api/v1/admin/units/:id',
        'PATCH /api/v1/admin/units/:id/visibility',
        'DELETE /api/v1/admin/units/:id',
        'GET /api/v1/admin/backup',
        'POST /api/v1/admin/videos',
        'POST /api/v1/admin/videos/:id/status',
        'DELETE /api/v1/admin/videos/:id',
        'GET /api/v1/admin/study-materials',
        'POST /api/v1/admin/study-materials/upload',
        'PUT /api/v1/admin/study-materials/:id',
        'POST /api/v1/admin/study-materials/:id/publish',
        'DELETE /api/v1/admin/study-materials/:id',
        'GET /api/v1/admin/question-import-drafts',
        'PUT /api/v1/admin/question-import-drafts/:id',
        'POST /api/v1/admin/question-import-drafts/:id/publish',
        'POST /api/v1/admin/question-import-drafts/:id/reject',
      ],
    });
  });

  app.get(
    '/api/offline/pack',
    requireAuth,
    asyncRoute(async (req, res) => {
      const user = req.authUser!;
      const yearFilter = user.role === 'student' && user.academicYearId ? user.academicYearId : null;

<<<<<<< HEAD
      const [years, units, questionsRaw, studyMaterialsRaw] = await Promise.all([
        db.query<Record<string, unknown>>(
          'SELECT id, code, name, description, sort_order FROM academic_years ORDER BY sort_order'
        ),
        db.query<Record<string, unknown>>(
          `SELECT id, academic_year_id, unit_number, name, description, syllabus, learning_materials_json
           FROM physics_units
           WHERE ($1 = 'admin' OR is_hidden = 0)
           ORDER BY academic_year_id, unit_number`,
          [user.role]
        ),
        yearFilter
          ? db.query<Record<string, unknown>>(
              `SELECT * FROM questions
               WHERE status = 'published' AND academic_year_id = $1
               ORDER BY id DESC LIMIT 300`,
              [yearFilter]
            )
          : db.query<Record<string, unknown>>(
              `SELECT * FROM questions WHERE status = 'published' ORDER BY id DESC LIMIT 450`
            ),
        yearFilter
          ? db.query<Record<string, unknown>>(
              `SELECT id, academic_year_id, unit_id, semester, topic, title, summary, content,
                      source_filename, file_type
               FROM study_materials
               WHERE academic_year_id = $1 AND status = 'published'
               ORDER BY topic, id`,
              [yearFilter]
            )
          : Promise.resolve([] as Array<Record<string, unknown>>),
      ]);

      res.json({
        downloadedAt: new Date().toISOString(),
        userCode: user.userCode,
        years: years.map((y) => ({
          id: Number(y.id),
          code: String(y.code),
          name: String(y.name),
          description: String(y.description),
          sortOrder: Number(y.sort_order),
        })),
        units: units.map((u) => ({
          id: Number(u.id),
          academicYearId: Number(u.academic_year_id),
          unitNumber: Number(u.unit_number),
          name: String(u.name),
          description: String(u.description),
          syllabus: String(u.syllabus),
          learningMaterials: JSON.parse(String(u.learning_materials_json || '[]')),
        })),
        studyMaterials: studyMaterialsRaw.map((material) => ({
          id: Number(material.id),
          academicYearId: Number(material.academic_year_id),
          unitId: material.unit_id == null ? null : Number(material.unit_id),
          semester: material.semester == null ? null : String(material.semester),
          topic: String(material.topic),
          title: String(material.title),
          summary: String(material.summary),
          content: String(material.content),
          sourceFilename: String(material.source_filename),
          fileType: String(material.file_type),
        })),
        questions: questionsRaw.map((q) => ({
          ...mapQuestionForClient(q),
          academicYearId: Number(q.academic_year_id),
          unitId: Number(q.unit_id),
          correctAnswer: String(q.correct_answer),
          numericalTolerance: Number(q.numerical_tolerance ?? 2),
          explanation: String(q.explanation),
          stepByStep: JSON.parse(String(q.step_by_step_json || '[]')),
          pairsSolution:
            q.category === 'match_formula'
              ? (JSON.parse(String(q.correct_answer || '{}')) as Record<string, string>)
              : undefined,
        })),
      });
    })
  );
=======
    const years = db.prepare('SELECT id, code, name, description, sort_order FROM academic_years ORDER BY sort_order').all() as Array<Record<string, unknown>>;
    const units = db
      .prepare(
        `SELECT id, academic_year_id, unit_number, name, description, syllabus, learning_materials_json
         FROM physics_units
         WHERE (? = 'admin' OR is_hidden = 0)
         ORDER BY academic_year_id, unit_number`
      )
      .all(user.role) as Array<Record<string, unknown>>;

    const questionsRaw = yearFilter
      ? (db
          .prepare(
            `SELECT * FROM questions WHERE status = 'published' AND academic_year_id = ? ORDER BY id DESC LIMIT 300`
          )
          .all(yearFilter) as Array<Record<string, unknown>>)
      : (db
          .prepare(`SELECT * FROM questions WHERE status = 'published' ORDER BY id DESC LIMIT 450`)
          .all() as Array<Record<string, unknown>>);

    const studyMaterials = yearFilter
      ? db
          .prepare(
            `SELECT id, academic_year_id, unit_id, semester, topic, title, summary, content,
                    source_filename, file_type
             FROM study_materials
             WHERE academic_year_id = ? AND status = 'published'
             ORDER BY topic, id`
          )
          .all(yearFilter)
          .map((material: Record<string, unknown>) => ({
            id: Number(material.id),
            academicYearId: Number(material.academic_year_id),
            unitId: material.unit_id == null ? null : Number(material.unit_id),
            semester: material.semester == null ? null : String(material.semester),
            topic: String(material.topic),
            title: String(material.title),
            summary: String(material.summary),
            content: String(material.content),
            sourceFilename: String(material.source_filename),
            fileType: String(material.file_type),
          }))
      : [];

    res.json({
      downloadedAt: new Date().toISOString(),
      userCode: user.userCode,
      years: years.map((y) => ({
        id: Number(y.id),
        code: String(y.code),
        name: String(y.name),
        description: String(y.description),
        sortOrder: Number(y.sort_order),
      })),
      units: units.map((u) => ({
        id: Number(u.id),
        academicYearId: Number(u.academic_year_id),
        unitNumber: Number(u.unit_number),
        name: String(u.name),
        description: String(u.description),
        syllabus: String(u.syllabus),
        learningMaterials: JSON.parse(String(u.learning_materials_json || '[]')),
      })),
      studyMaterials,
      questions: questionsRaw.map((q) => ({
        ...mapQuestionForClient(q),
        academicYearId: Number(q.academic_year_id),
        unitId: Number(q.unit_id),
        correctAnswer: String(q.correct_answer),
        numericalTolerance: Number(q.numerical_tolerance ?? 2),
        explanation: String(q.explanation),
        stepByStep: JSON.parse(String(q.step_by_step_json || '[]')),
        pairsSolution:
          q.category === 'match_formula'
            ? (JSON.parse(String(q.correct_answer || '{}')) as Record<string, string>)
            : undefined,
      })),
    });
  });

  app.post('/api/sync/offline-challenges', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const body = req.body as {
      platform?: string;
      submissions?: Array<{
        clientSubmissionId?: string;
        academicYearId?: number;
        unitId?: number | null;
        category?: ChallengeCategory;
        difficulty?: string;
        timerSeconds?: number;
        timeTakenSeconds?: number;
        answers?: Array<{
          questionId: number;
          selectedAnswer?: string;
          selectedUnit?: string;
          timeSpentSeconds?: number;
        }>;
      }>;
    };

    const platform = String(body.platform ?? 'pwa').slice(0, 32);
    const submissions = Array.isArray(body.submissions) ? body.submissions.slice(0, 25) : [];
    const synced: Array<{ clientSubmissionId: string; sessionId: number; pointsAwarded: number }> = [];
    const skippedDuplicates: string[] = [];

    const todayKey = getKolkataDateKey();

    db.exec('BEGIN IMMEDIATE');
    try {
      for (const sub of submissions) {
        const clientSubId = String(sub.clientSubmissionId ?? '').trim().slice(0, 80);
        if (!clientSubId) continue;

        const existing = db
          .prepare(`SELECT id FROM challenge_sessions WHERE user_id = ? AND client_submission_id = ?`)
          .get(user.id, clientSubId) as { id: number } | undefined;
        if (existing) {
          skippedDuplicates.push(clientSubId);
          continue;
        }

        const answers = Array.isArray(sub.answers) ? sub.answers : [];
        if (answers.length === 0) continue;

        const questionIds = Array.from(new Set(answers.map((a) => Number(a.questionId)).filter((n) => n > 0)));
        if (questionIds.length === 0) continue;

        const placeholders = questionIds.map(() => '?').join(',');
        const qRows = db
          .prepare(`SELECT * FROM questions WHERE id IN (${placeholders}) AND status = 'published'`)
          .all(...questionIds) as Array<Record<string, unknown>>;
        if (qRows.length === 0) continue;

        const qById = new Map<number, Record<string, unknown>>(qRows.map((q) => [Number(q.id), q]));
        const category = (sub.category ?? String(qRows[0].category)) as ChallengeCategory;
        const requestedTimer = Number(sub.timerSeconds ?? 15);
        const timerSec =
          category === 'numerical_challenge'
            ? NUMERICAL_CHALLENGE_TIMER_OPTIONS.some((option) => option === requestedTimer)
              ? requestedTimer
              : 15
            : Math.max(10, Math.min(50, Number(sub.timerSeconds ?? 15)));
        const answerMap = new Map(
          answers.map((a) => [
            Number(a.questionId),
            {
              selectedAnswer: String(a.selectedAnswer ?? '').trim(),
              selectedUnit: a.selectedUnit ? String(a.selectedUnit).trim() : undefined,
              timeSpentSeconds: Math.max(
                0,
                Math.min(
                  category === 'numerical_challenge' ? timerSec : 15,
                  Number(a.timeSpentSeconds ?? 0)
                )
              ),
            },
          ])
        );

        const statuses: Array<'correct' | 'wrong' | 'unanswered'> = [];
        const gradedRows: Array<{
          questionId: number;
          selectedAnswer: string;
          status: 'correct' | 'wrong' | 'unanswered';
          pointsEarned: number;
          timeSpentSeconds: number;
        }> = [];

        for (const qId of questionIds) {
          const q = qById.get(qId);
          if (!q) continue;
          const submitted = answerMap.get(qId);
          const selectedRaw = submitted?.selectedAnswer ?? '';
          const qCat = q.category as ChallengeCategory;
          const expected = String(q.correct_answer);
          let status: 'correct' | 'wrong' | 'unanswered' = 'unanswered';

          if (selectedRaw) {
            if (qCat === 'numerical_challenge') {
              status = evaluateNumericalAnswer({
                submittedValue: selectedRaw,
                submittedUnit: submitted?.selectedUnit,
                expectedValue: expected,
                expectedUnit: q.expected_unit ? String(q.expected_unit) : '',
                tolerancePct: Number(q.numerical_tolerance ?? 2),
              })
                ? 'correct'
                : 'wrong';
            } else if (qCat === 'match_formula') {
              let ok = false;
              try {
                const subObj = JSON.parse(selectedRaw) as Record<string, string>;
                const expObj = JSON.parse(expected) as Record<string, string>;
                const keys = Object.keys(expObj);
                ok =
                  keys.length > 0 &&
                  keys.every((k) => (subObj[k] ?? '').trim().toLowerCase() === expObj[k].trim().toLowerCase());
              } catch {
                ok = false;
              }
              status = ok ? 'correct' : 'wrong';
            } else {
              status = selectedRaw.toLowerCase() === expected.toLowerCase() ? 'correct' : 'wrong';
            }
          }
          statuses.push(status);
          gradedRows.push({
            questionId: qId,
            selectedAnswer:
              qCat === 'numerical_challenge' && selectedRaw && submitted?.selectedUnit
                ? `${selectedRaw} ${submitted.selectedUnit}`
                : selectedRaw || 'Not Answered',
            status,
            pointsEarned: getTimedAnswerPoints(
              status,
              submitted?.timeSpentSeconds ?? timerSec,
              timerSec,
              Number(getSystemChallengeSettings(db).baseMaxScore ?? 950),
              Number(getSystemChallengeSettings(db).finalSecondBonus ?? 50),
              Number(getSystemChallengeSettings(db).maxScore ?? 1000)
            ),
            timeSpentSeconds: submitted?.timeSpentSeconds ?? timerSec,
          });
        }

        const scoreEval = calculateTimedChallengeScore(
          statuses,
          gradedRows.map((row) => row.timeSpentSeconds),
          timerSec,
          Number(getSystemChallengeSettings(db).baseMaxScore ?? 950),
          Number(getSystemChallengeSettings(db).finalSecondBonus ?? 50),
          Number(getSystemChallengeSettings(db).maxScore ?? 1000)
        );
        const coinsEarned =
          user.role === 'student' &&
          ['physics_quiz', 'equation_challenge', 'numerical_challenge'].includes(category)
            ? scoreEval.correctCount * COINS_PER_CORRECT_ANSWER
            : 0;
        const yearId = Number(sub.academicYearId ?? qRows[0].academic_year_id);
        const unitId = sub.unitId ? Number(sub.unitId) : null;
        const difficulty = String(sub.difficulty ?? 'mixed');
        const timeTaken = Math.max(1, Math.min(gradedRows.length * timerSec + 30, Number(sub.timeTakenSeconds ?? 10)));
>>>>>>> 4de4f6f (Updated Physics Arena project)

  app.post(
    '/api/sync/offline-challenges',
    requireAuth,
    asyncRoute(async (req, res) => {
      const user = req.authUser!;
      const body = req.body as {
        platform?: string;
        submissions?: Array<{
          clientSubmissionId?: string;
          academicYearId?: number;
          unitId?: number | null;
          category?: ChallengeCategory;
          difficulty?: string;
          timerSeconds?: number;
          timeTakenSeconds?: number;
          answers?: Array<{
            questionId: number;
            selectedAnswer?: string;
            selectedUnit?: string;
            timeSpentSeconds?: number;
          }>;
        }>;
      };

      const platform = String(body.platform ?? 'pwa').slice(0, 32);
      const submissions = Array.isArray(body.submissions) ? body.submissions.slice(0, 25) : [];
      const settings = await getSystemChallengeSettings(db);
      const baseMaxScore = Number(settings.baseMaxScore ?? 950);
      const finalSecondBonus = Number(settings.finalSecondBonus ?? 50);
      const maxScore = Number(settings.maxScore ?? 1000);
      const todayKey = getKolkataDateKey();

      try {
        const result = await db.transaction(async (tx) => {
          const synced: Array<{
            clientSubmissionId: string;
            sessionId: number;
            pointsAwarded: number;
          }> = [];
          const skippedDuplicates: string[] = [];

          for (const sub of submissions) {
            const clientSubId = String(sub.clientSubmissionId ?? '').trim().slice(0, 80);
            if (!clientSubId) continue;

<<<<<<< HEAD
            const existing = await tx.queryOne<{ id: number }>(
              `SELECT id FROM challenge_sessions WHERE user_id = $1 AND client_submission_id = $2`,
              [user.id, clientSubId]
            );
            if (existing) {
              skippedDuplicates.push(clientSubId);
              continue;
            }
=======
          db.prepare(
            `UPDATE student_profiles
             SET total_points = ?, current_streak = ?, longest_streak = ?, last_active_date = ?,
                 total_challenges = ?, total_correct = ?, total_answered = ?, coins = coins + ?
             WHERE user_id = ?`
          ).run(
            newTotalPoints,
            streakInfo.newStreak,
            newLongestStreak,
            todayKey,
            newChallenges,
            newCorrect,
            newAnswered,
            coinsEarned,
            user.id
          );
>>>>>>> 4de4f6f (Updated Physics Arena project)

            const answers = Array.isArray(sub.answers) ? sub.answers : [];
            if (answers.length === 0) continue;

            const questionIds = Array.from(
              new Set(answers.map((a) => Number(a.questionId)).filter((n) => n > 0))
            );
            if (questionIds.length === 0) continue;

            const qRows = await tx.query<Record<string, unknown>>(
              `SELECT * FROM questions
               WHERE id IN (${questionIds.map((_, i) => `$${i + 1}`).join(',')})
                 AND status = 'published'`,
              questionIds
            );
            if (qRows.length === 0) continue;

            const qById = new Map<number, Record<string, unknown>>(
              qRows.map((q) => [Number(q.id), q])
            );
            const answerMap = new Map(
              answers.map((a) => [
                Number(a.questionId),
                {
                  selectedAnswer: String(a.selectedAnswer ?? '').trim(),
                  selectedUnit: a.selectedUnit ? String(a.selectedUnit).trim() : undefined,
                  timeSpentSeconds: Math.max(0, Math.min(15, Number(a.timeSpentSeconds ?? 0))),
                },
              ])
            );

            const statuses: Array<'correct' | 'wrong' | 'unanswered'> = [];
            const gradedRows: Array<{
              questionId: number;
              selectedAnswer: string;
              status: 'correct' | 'wrong' | 'unanswered';
              pointsEarned: number;
              timeSpentSeconds: number;
            }> = [];

            for (const qId of questionIds) {
              const q = qById.get(qId);
              if (!q) continue;
              const submitted = answerMap.get(qId);
              const selectedRaw = submitted?.selectedAnswer ?? '';
              const qCat = q.category as ChallengeCategory;
              const expected = String(q.correct_answer);
              let status: 'correct' | 'wrong' | 'unanswered' = 'unanswered';

              if (selectedRaw) {
                if (qCat === 'numerical_challenge') {
                  status = evaluateNumericalAnswer({
                    submittedValue: selectedRaw,
                    submittedUnit: submitted?.selectedUnit,
                    expectedValue: expected,
                    expectedUnit: q.expected_unit ? String(q.expected_unit) : '',
                    tolerancePct: Number(q.numerical_tolerance ?? 2),
                  })
                    ? 'correct'
                    : 'wrong';
                } else if (qCat === 'match_formula') {
                  let ok = false;
                  try {
                    const subObj = JSON.parse(selectedRaw) as Record<string, string>;
                    const expObj = JSON.parse(expected) as Record<string, string>;
                    const keys = Object.keys(expObj);
                    ok =
                      keys.length > 0 &&
                      keys.every(
                        (k) =>
                          (subObj[k] ?? '').trim().toLowerCase() ===
                          expObj[k].trim().toLowerCase()
                      );
                  } catch {
                    ok = false;
                  }
                  status = ok ? 'correct' : 'wrong';
                } else {
                  status =
                    selectedRaw.toLowerCase() === expected.toLowerCase() ? 'correct' : 'wrong';
                }
              }
              statuses.push(status);
              gradedRows.push({
                questionId: qId,
                selectedAnswer:
                  qCat === 'numerical_challenge' && selectedRaw && submitted?.selectedUnit
                    ? `${selectedRaw} ${submitted.selectedUnit}`
                    : selectedRaw || 'Not Answered',
                status,
                pointsEarned: getTimedAnswerPoints(
                  status,
                  submitted?.timeSpentSeconds ?? Number(sub.timerSeconds ?? 15),
                  Number(sub.timerSeconds ?? 15),
                  baseMaxScore,
                  finalSecondBonus,
                  maxScore
                ),
                timeSpentSeconds: submitted?.timeSpentSeconds ?? Number(sub.timerSeconds ?? 15),
              });
            }

            const scoreEval = calculateTimedChallengeScore(
              statuses,
              gradedRows.map((row) => row.timeSpentSeconds),
              Number(sub.timerSeconds ?? 15),
              baseMaxScore,
              finalSecondBonus,
              maxScore
            );
            const yearId = Number(sub.academicYearId ?? qRows[0].academic_year_id);
            const unitId = sub.unitId ? Number(sub.unitId) : null;
            const category = (sub.category ?? String(qRows[0].category)) as ChallengeCategory;
            const difficulty = String(sub.difficulty ?? 'mixed');
            const timerSec = Math.max(10, Math.min(50, Number(sub.timerSeconds ?? 15)));
            const timeTaken = Math.max(
              1,
              Math.min(gradedRows.length * timerSec + 30, Number(sub.timeTakenSeconds ?? 10))
            );

            const sessionId = await tx.insertReturningId(
              `INSERT INTO challenge_sessions (
                 user_id, academic_year_id, unit_id, category, difficulty, question_count, timer_seconds,
                 is_daily, question_ids_json, started_at, submitted_at, status,
                 correct_count, wrong_count, unanswered_count, academic_marks, max_academic_marks,
                 points_awarded, accuracy_pct, time_taken_seconds, client_submission_id, source_platform
               ) VALUES (
                 $1, $2, $3, $4, $5, $6, $7, 0, $8, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 'completed',
                 $9, $10, $11, $12, $13, $14, $15, $16, $17, $18
               )
               RETURNING id`,
              [
                user.id,
                yearId,
                unitId,
                category,
                difficulty,
                gradedRows.length,
                timerSec,
                JSON.stringify(gradedRows.map((g) => g.questionId)),
                scoreEval.correctCount,
                scoreEval.wrongCount,
                scoreEval.unansweredCount,
                scoreEval.academicMarks,
                scoreEval.maxAcademicMarks,
                scoreEval.gamificationPoints,
                scoreEval.accuracyPct,
                timeTaken,
                clientSubId,
                platform,
              ]
            );

            for (const item of gradedRows) {
              await tx.execute(
                `INSERT INTO student_answers
                   (session_id, question_id, selected_answer, is_correct, answer_status, time_spent_seconds, points_earned)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [
                  sessionId,
                  item.questionId,
                  item.selectedAnswer,
                  item.status === 'correct' ? 1 : 0,
                  item.status,
                  item.timeSpentSeconds,
                  item.pointsEarned,
                ]
              );
            }

            await tx.execute(
              `INSERT INTO points_transactions (user_id, session_id, daily_challenge_id, points, reason, kolkata_date)
               VALUES ($1, $2, NULL, $3, $4, $5::date)`,
              [
                user.id,
                sessionId,
                scoreEval.gamificationPoints,
                `Offline Sync (${platform}) · ${category}`,
                todayKey,
              ]
            );

            if (user.role === 'student') {
              const sp = await tx.queryOne<Record<string, unknown>>(
                'SELECT * FROM student_profiles WHERE user_id = $1 FOR UPDATE',
                [user.id]
              );
              if (sp) {
                const streakInfo = computeUpdatedStreak(
                  sp.last_active_date ? String(sp.last_active_date) : null,
                  Number(sp.current_streak ?? 0),
                  todayKey
                );
                const newTotalPoints = Number(sp.total_points ?? 0) + scoreEval.gamificationPoints;
                const newChallenges = Number(sp.total_challenges ?? 0) + 1;
                const newCorrect = Number(sp.total_correct ?? 0) + scoreEval.correctCount;
                const newAnswered =
                  Number(sp.total_answered ?? 0) + scoreEval.correctCount + scoreEval.wrongCount;
                const newLongestStreak = Math.max(
                  Number(sp.longest_streak ?? 0),
                  streakInfo.newStreak
                );

                await tx.execute(
                  `UPDATE student_profiles
                   SET total_points = $1, current_streak = $2, longest_streak = $3,
                       last_active_date = $4::date, total_challenges = $5,
                       total_correct = $6, total_answered = $7
                   WHERE user_id = $8`,
                  [
                    newTotalPoints,
                    streakInfo.newStreak,
                    newLongestStreak,
                    todayKey,
                    newChallenges,
                    newCorrect,
                    newAnswered,
                    user.id,
                  ]
                );

                const allAch = await tx.query<Record<string, unknown>>(
                  'SELECT * FROM achievements'
                );
                for (const ach of allAch) {
                  const achId = Number(ach.id);
                  const tType = String(ach.threshold_type);
                  const tVal = Number(ach.threshold_value);
                  const qualifies =
                    (tType === 'challenges' && newChallenges >= tVal) ||
                    (tType === 'streak' && streakInfo.newStreak >= tVal) ||
                    (tType === 'points' && newTotalPoints >= tVal) ||
                    (tType === 'accuracy' && scoreEval.accuracyPct >= tVal);
                  if (qualifies) {
                    await tx.execute(
                      `INSERT INTO student_achievements (user_id, achievement_id)
                       VALUES ($1, $2)
                       ON CONFLICT (user_id, achievement_id) DO NOTHING`,
                      [user.id, achId]
                    );
                  }
                }
              }
            }

            synced.push({
              clientSubmissionId: clientSubId,
              sessionId,
              pointsAwarded: scoreEval.gamificationPoints,
            });
          }

          return { synced, skippedDuplicates };
        });

        res.json({ ok: true, ...result });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Offline sync failed.' });
      }
    })
  );
}

class ConflictError extends Error {}

function mapQuestionForClient(row: Record<string, unknown>): ChallengeQuestionClient {
  const category = row.category as ChallengeCategory;
  const rawOptions = JSON.parse(String(row.options_json || '[]')) as string[];
  const options = category === 'true_false' ? ['True', 'False'] : shuffleArray(rawOptions);

  let pairs: { leftItems: string[]; rightItems: string[] } | undefined;
  if (category === 'match_formula') {
    const rawPairs = JSON.parse(String(row.pairs_json || '[]')) as Array<{
      left: string;
      right: string;
    }>;
    pairs = {
      leftItems: rawPairs.map((p) => p.left),
      rightItems: shuffleArray(rawPairs.map((p) => p.right)),
    };
  }

  return {
    id: Number(row.id),
    category,
    difficulty: String(row.difficulty),
    subtype: row.subtype ? String(row.subtype) : undefined,
    prompt: String(row.prompt),
    formulaLatex: row.formula_latex ? String(row.formula_latex) : undefined,
    givenValues: JSON.parse(String(row.given_values_json || '[]')),
    requiredQuantity: row.required_quantity ? String(row.required_quantity) : undefined,
    expectedUnit: row.expected_unit ? String(row.expected_unit) : undefined,
    options,
    pairs,
    imageUrl: row.image_url ? String(row.image_url) : undefined,
  };
}

function mapQuestionAdmin(r: Record<string, unknown>) {
  return {
    id: Number(r.id),
    academicYearId: Number(r.academic_year_id),
    unitId: Number(r.unit_id),
    academicYearName: String(r.academic_year_name ?? ''),
    unitName: String(r.unit_name ?? ''),
    category: r.category as ChallengeCategory,
    difficulty: String(r.difficulty),
    subtype: r.subtype ? String(r.subtype) : undefined,
    prompt: String(r.prompt),
    formulaLatex: r.formula_latex ? String(r.formula_latex) : undefined,
    givenValues: JSON.parse(String(r.given_values_json || '[]')),
    requiredQuantity: r.required_quantity ? String(r.required_quantity) : undefined,
    correctAnswer: String(r.correct_answer),
    numericalTolerance: Number(r.numerical_tolerance ?? 2),
    expectedUnit: r.expected_unit ? String(r.expected_unit) : undefined,
    options: JSON.parse(String(r.options_json || '[]')),
    pairs: JSON.parse(String(r.pairs_json || '[]')),
    explanation: String(r.explanation),
    stepByStep: JSON.parse(String(r.step_by_step_json || '[]')),
    imageUrl: r.image_url ? String(r.image_url) : undefined,
    status: String(r.status),
    createdByName: r.creator_name ? String(r.creator_name) : 'Department',
    createdAt: String(r.created_at),
  };
}

async function queryLeaderboard(
  db: DbClient,
  opts: {
    scope: 'college' | 'year' | 'unit' | 'weekly' | 'monthly';
    academicYearId?: number;
    unitId?: number;
    currentUserId?: number;
  }
): Promise<LeaderboardEntry[]> {
  const weekStart = getKolkataWeekStartKey();
  const monthKey = getKolkataMonthKey();

  let rows: Array<Record<string, unknown>> = [];

  if (opts.scope === 'weekly') {
    rows = await db.query<Record<string, unknown>>(
      `SELECT u.id AS user_id, u.name AS student_name, ay.name AS academic_year_name,
              COALESCE(SUM(pt.points), 0) AS total_points,
              sp.total_challenges,
              CASE WHEN sp.total_answered > 0
                   THEN ROUND(sp.total_correct * 100.0 / sp.total_answered, 1)
                   ELSE 0 END AS accuracy_pct
       FROM users u
       JOIN student_profiles sp ON sp.user_id = u.id
       JOIN academic_years ay ON ay.id = sp.academic_year_id
       LEFT JOIN points_transactions pt ON pt.user_id = u.id AND pt.kolkata_date >= $1::date
       WHERE u.role = 'student' AND u.is_active = 1
       GROUP BY u.id, u.name, ay.name, sp.total_challenges, sp.total_answered, sp.total_correct
       ORDER BY total_points DESC, accuracy_pct DESC, sp.total_challenges ASC, u.id ASC`,
      [weekStart]
    );
  } else if (opts.scope === 'monthly') {
    rows = await db.query<Record<string, unknown>>(
      `SELECT u.id AS user_id, u.name AS student_name, ay.name AS academic_year_name,
              COALESCE(SUM(pt.points), 0) AS total_points,
              sp.total_challenges,
              CASE WHEN sp.total_answered > 0
                   THEN ROUND(sp.total_correct * 100.0 / sp.total_answered, 1)
                   ELSE 0 END AS accuracy_pct
       FROM users u
       JOIN student_profiles sp ON sp.user_id = u.id
       JOIN academic_years ay ON ay.id = sp.academic_year_id
       LEFT JOIN points_transactions pt ON pt.user_id = u.id AND to_char(pt.kolkata_date, 'YYYY-MM') = $1
       WHERE u.role = 'student' AND u.is_active = 1
       GROUP BY u.id, u.name, ay.name, sp.total_challenges, sp.total_answered, sp.total_correct
       ORDER BY total_points DESC, accuracy_pct DESC, sp.total_challenges ASC, u.id ASC`,
      [monthKey]
    );
  } else if (opts.scope === 'unit' && opts.unitId) {
    rows = await db.query<Record<string, unknown>>(
      `SELECT u.id AS user_id, u.name AS student_name, ay.name AS academic_year_name,
              COALESCE(SUM(cs.points_awarded), 0) AS total_points,
              COUNT(cs.id) AS total_challenges,
              COALESCE(ROUND(AVG(cs.accuracy_pct)::numeric, 1), 0) AS accuracy_pct
       FROM users u
       JOIN student_profiles sp ON sp.user_id = u.id
       JOIN academic_years ay ON ay.id = sp.academic_year_id
       LEFT JOIN challenge_sessions cs ON cs.user_id = u.id AND cs.unit_id = $1 AND cs.status = 'completed'
       WHERE u.role = 'student' AND u.is_active = 1
       GROUP BY u.id, u.name, ay.name
       ORDER BY total_points DESC, accuracy_pct DESC, total_challenges ASC, u.id ASC`,
      [opts.unitId]
    );
  } else {
    const useYear = opts.scope === 'year' && Boolean(opts.academicYearId);
    const params: SqlParam[] = useYear ? [opts.academicYearId!] : [];
    const yearFilter = useYear ? 'AND sp.academic_year_id = $1' : '';
    rows = await db.query<Record<string, unknown>>(
      `SELECT u.id AS user_id, u.name AS student_name, ay.name AS academic_year_name,
              sp.total_points, sp.total_challenges,
              CASE WHEN sp.total_answered > 0
                   THEN ROUND(sp.total_correct * 100.0 / sp.total_answered, 1)
                   ELSE 0 END AS accuracy_pct
       FROM users u
       JOIN student_profiles sp ON sp.user_id = u.id
       JOIN academic_years ay ON ay.id = sp.academic_year_id
       WHERE u.role = 'student' AND u.is_active = 1 ${yearFilter}
       ORDER BY sp.total_points DESC, accuracy_pct DESC, sp.total_challenges ASC, u.id ASC`,
      params
    );
  }

  return rows.map((r, idx) => ({
    rank: idx + 1,
    userId: Number(r.user_id),
    studentName: String(r.student_name),
    academicYearName: String(r.academic_year_name),
    totalPoints: Number(r.total_points),
    completedChallenges: Number(r.total_challenges),
    accuracyPct: Number(r.accuracy_pct),
    isCurrentUser: opts.currentUserId ? Number(r.user_id) === opts.currentUserId : false,
  }));
}

async function queryFilteredReports(
  db: DbClient,
  user: AuthUser,
  query: Record<string, string>
): Promise<StudentReportRow[]> {
  const clauses: string[] = [`cs.status = 'completed'`];
  const params: SqlParam[] = [];
  const push = (val: SqlParam) => {
    params.push(val);
    return `$${params.length}`;
  };

  if (user.role === 'student') {
    clauses.push(`cs.user_id = ${push(user.id)}`);
  } else if (user.role === 'faculty' && user.assignedYearIds && user.assignedYearIds.length > 0) {
    const placeholders = user.assignedYearIds.map((id) => push(id)).join(',');
    clauses.push(`cs.academic_year_id IN (${placeholders})`);
  }

  if (query.dateFrom) {
    clauses.push(`(cs.submitted_at)::date >= ${push(query.dateFrom)}::date`);
  }
  if (query.dateTo) {
    clauses.push(`(cs.submitted_at)::date <= ${push(query.dateTo)}::date`);
  }
  if (query.userCode) {
    clauses.push(`UPPER(u.user_code) LIKE ${push(`%${query.userCode.trim().toUpperCase()}%`)}`);
  }
  if (query.registerNumber) {
    clauses.push(
      `UPPER(sp.register_number) LIKE ${push(`%${query.registerNumber.trim().toUpperCase()}%`)}`
    );
  }
  if (query.academicYearId) {
    clauses.push(`cs.academic_year_id = ${push(Number(query.academicYearId))}`);
  }
  if (query.unitId) {
    clauses.push(`cs.unit_id = ${push(Number(query.unitId))}`);
  }
  if (query.category) {
    clauses.push(`cs.category = ${push(query.category)}`);
  }
  if (query.difficulty && query.difficulty !== 'all') {
    clauses.push(`cs.difficulty = ${push(query.difficulty)}`);
  }

  const rows = await db.query<Record<string, unknown>>(
    `SELECT cs.id AS session_id, u.name AS student_name, sp.register_number, u.user_code,
            ay.name AS academic_year_name, cs.category, COALESCE(pu.name, 'All Units') AS unit_name,
            cs.difficulty, (cs.submitted_at)::date AS challenge_date,
            cs.started_at, cs.submitted_at, cs.time_taken_seconds,
            cs.question_count, cs.correct_count, cs.wrong_count, cs.unanswered_count,
            cs.academic_marks, cs.max_academic_marks, cs.points_awarded, cs.accuracy_pct
     FROM challenge_sessions cs
     JOIN users u ON u.id = cs.user_id
     JOIN student_profiles sp ON sp.user_id = u.id
     JOIN academic_years ay ON ay.id = cs.academic_year_id
     LEFT JOIN physics_units pu ON pu.id = cs.unit_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY cs.submitted_at DESC, cs.id DESC
     LIMIT 300`,
    params
  );

  return rows.map((r) => ({
    sessionId: Number(r.session_id),
    studentName: String(r.student_name),
    registerNumber: String(r.register_number),
    userCode: String(r.user_code),
    academicYearName: String(r.academic_year_name),
    category: r.category as ChallengeCategory,
    unitName: String(r.unit_name),
    difficulty: String(r.difficulty),
    challengeDate: String(r.challenge_date),
    startedAt: String(r.started_at),
    submittedAt: String(r.submitted_at),
    timeTakenSeconds: Number(r.time_taken_seconds),
    questionCount: Number(r.question_count),
    correctCount: Number(r.correct_count),
    wrongCount: Number(r.wrong_count),
    unansweredCount: Number(r.unanswered_count),
    academicMarks: Number(r.academic_marks),
    maxAcademicMarks: Number(r.max_academic_marks),
    pointsAwarded: Number(r.points_awarded),
    accuracyPct: Number(r.accuracy_pct),
  }));
}

function buildReportCharts(rows: StudentReportRow[]) {
  const byCategory = new Map<string, { points: number; count: number; accSum: number }>();
  const byDate = new Map<string, { points: number; attempts: number }>();
  const byUnit = new Map<string, { accSum: number; count: number }>();

  for (const r of rows) {
    const cat = byCategory.get(r.category) ?? { points: 0, count: 0, accSum: 0 };
    cat.points += r.pointsAwarded;
    cat.count += 1;
    cat.accSum += r.accuracyPct;
    byCategory.set(r.category, cat);

    const dt = byDate.get(r.challengeDate) ?? { points: 0, attempts: 0 };
    dt.points += r.pointsAwarded;
    dt.attempts += 1;
    byDate.set(r.challengeDate, dt);

    const un = byUnit.get(r.unitName) ?? { accSum: 0, count: 0 };
    un.accSum += r.accuracyPct;
    un.count += 1;
    byUnit.set(r.unitName, un);
  }

  return {
    categoryLabels: Array.from(byCategory.keys()),
    categoryPoints: Array.from(byCategory.values()).map((v) => v.points),
    dateLabels: Array.from(byDate.keys()).sort(),
    datePoints: Array.from(byDate.keys())
      .sort()
      .map((k) => byDate.get(k)!.points),
    unitLabels: Array.from(byUnit.keys()),
    unitAccuracy: Array.from(byUnit.values()).map((v) =>
      Math.round((v.accSum / v.count) * 10) / 10
    ),
  };
}

function csvEscape(val: string): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}
