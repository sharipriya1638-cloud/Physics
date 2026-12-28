import type { AppDatabase, DbClient } from './db.ts';
import { hashPassword } from './auth.ts';
import {
  SEED_QUESTIONS,
  SEED_UNITS,
  SEED_YEARS,
  FORMULA_CHALLENGE_QUESTIONS,
  REFERENCE_EQUATION_QUESTIONS,
  REFERENCE_FORMULA_QUESTIONS,
  SOUND_DOCX_QUESTIONS,
  SOUND_DOCX_TOPICS,
} from './seedData.ts';
import { getKolkataDateKey } from '../../frontend/src/shared/physicsRules.ts';

export async function seedDatabaseIfEmpty(db: AppDatabase): Promise<void> {
  const yearCountRow = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM academic_years');
  if (Number(yearCountRow?.cnt ?? 0) > 0) {
    await applyStudyContentMigrations(db);
    await ensureRequestedStudentAccount(db);
    await ensureTodayDailyChallenges(db);
    return;
  }

  await db.transaction(async (tx) => {
    const yearIdMap = new Map<string, number>();
    for (const y of SEED_YEARS) {
      const id = await tx.insertReturningId(
        `INSERT INTO academic_years (code, name, description, sort_order)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [y.code, y.name, y.description, y.sortOrder]
      );
      yearIdMap.set(y.code, id);
    }

    const unitIdMap = new Map<string, number>();
    for (const u of SEED_UNITS) {
      const yId = yearIdMap.get(u.yearCode)!;
      const id = await tx.insertReturningId(
        `INSERT INTO physics_units (academic_year_id, unit_number, name, description, syllabus, learning_materials_json)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [yId, u.unitNumber, u.name, u.description, u.syllabus, JSON.stringify(u.materials)]
      );
      unitIdMap.set(`${u.yearCode}-${u.unitNumber}`, id);
    }

    // Admin account: uses ADMIN_DEFAULT_PASSCODE env var if set, otherwise awaits first-run Admin setup/claim
    const envAdminPass = process.env.ADMIN_DEFAULT_PASSCODE?.trim();
    const adminHash = envAdminPass ? hashPassword(envAdminPass) : '';
    const adminId = await tx.insertReturningId(
      `INSERT INTO users (user_code, name, email, role, password_hash, must_change_password, is_active)
       VALUES ($1, $2, $3, 'admin', $4, 0, 1)
       RETURNING id`,
      ['ADMIN001', 'Prof. Meenakshi Sundaram', 'hod.physics@college.edu', adminHash]
    );

    // Faculty account
    const facId = await tx.insertReturningId(
      `INSERT INTO users (user_code, name, email, role, password_hash, must_change_password, is_active)
       VALUES ($1, $2, $3, 'faculty', $4, 0, 1)
       RETURNING id`,
      ['FAC001', 'Dr. Arvind Menon', 'arvind.menon@college.edu', hashPassword('Faculty@2026')]
    );
    const ug1Id = yearIdMap.get('UG1')!;
    const ug2Id = yearIdMap.get('UG2')!;
    const ug3Id = yearIdMap.get('UG3')!;

    await tx.execute(
      `INSERT INTO faculty_profiles (user_id, department, designation, assigned_year_ids_json, assigned_unit_ids_json)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        facId,
        'Department of Physics',
        'Associate Professor',
        JSON.stringify([ug1Id, ug2Id]),
        JSON.stringify([
          unitIdMap.get('UG1-1')!,
          unitIdMap.get('UG1-4')!,
          unitIdMap.get('UG1-5')!,
          unitIdMap.get('UG2-2')!,
          unitIdMap.get('UG2-3')!,
        ]),
      ]
    );

    // Sample Students
    const todayKolkata = getKolkataDateKey();
    const students = [
      {
        code: 'BU24PHY001',
        name: 'Ananya Krishnan',
        email: 'ananya.k@college.edu',
        regNo: '24BSC101',
        yearId: ug1Id,
        dob: '2006-04-15',
        initialPass: '2006-04-15',
        mustChange: 1,
        points: 1180,
        streak: 4,
        challenges: 3,
        correct: 21,
        answered: 27,
      },
      {
        code: 'BU24PHY002',
        name: 'Karthik Subramanian',
        email: 'karthik.s@college.edu',
        regNo: '24BSC102',
        yearId: ug1Id,
        dob: '2006-08-21',
        initialPass: 'Physics@2026',
        mustChange: 0,
        points: 1640,
        streak: 7,
        challenges: 4,
        correct: 30,
        answered: 36,
      },
      {
        code: 'BU23PHY014',
        name: 'Divya Bharathi',
        email: 'divya.b@college.edu',
        regNo: '23BSC214',
        yearId: ug2Id,
        dob: '2005-03-10',
        initialPass: 'Physics@2026',
        mustChange: 0,
        points: 2150,
        streak: 11,
        challenges: 5,
        correct: 39,
        answered: 45,
      },
      {
        code: 'BU22PHY008',
        name: 'Rohan Venkat',
        email: 'rohan.v@college.edu',
        regNo: '22BSC308',
        yearId: ug3Id,
        dob: '2004-11-05',
        initialPass: 'Physics@2026',
        mustChange: 0,
        points: 1920,
        streak: 6,
        challenges: 4,
        correct: 35,
        answered: 41,
      },
      {
        code: 'BU24PHY005',
        name: 'Meera Nair',
        email: 'meera.n@college.edu',
        regNo: '24BSC105',
        yearId: ug1Id,
        dob: '2006-01-19',
        initialPass: '2006-01-19',
        mustChange: 1,
        points: 890,
        streak: 2,
        challenges: 2,
        correct: 16,
        answered: 20,
      },
      {
        code: 'BU240507',
        name: 'Student BU240507',
        email: 'bu240507@college.edu',
        regNo: 'BU240507',
        yearId: ug1Id,
        dob: '14/10/2006',
        initialPass: '14/10/2006',
        mustChange: 1,
        points: 0,
        streak: 0,
        challenges: 0,
        correct: 0,
        answered: 0,
      },
      {
        code: 'BUZ48587',
        name: 'Student BUZ48587',
        email: 'buz48587@college.edu',
        regNo: 'BUZ48587',
        yearId: ug1Id,
        dob: '14/10/2006',
        initialPass: '14/10/2006',
        mustChange: 1,
        points: 0,
        streak: 0,
        challenges: 0,
        correct: 0,
        answered: 0,
      },
    ];

    const studentUserIds: number[] = [];
    for (const st of students) {
      const uId = await tx.insertReturningId(
        `INSERT INTO users (user_code, name, email, role, password_hash, must_change_password, is_active)
         VALUES ($1, $2, $3, 'student', $4, $5, 1)
         RETURNING id`,
        [st.code, st.name, st.email, hashPassword(st.initialPass), st.mustChange]
      );
      studentUserIds.push(uId);
      await tx.execute(
        `INSERT INTO student_profiles (
           user_id, register_number, academic_year_id, dob_hash,
           total_points, current_streak, longest_streak, last_active_date,
           total_challenges, total_correct, total_answered
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9, $10, $11)`,
        [
          uId,
          st.regNo,
          st.yearId,
          hashPassword(st.dob),
          st.points,
          st.streak,
          st.streak,
          todayKolkata,
          st.challenges,
          st.correct,
          st.answered,
        ]
      );
    }

    // Questions
    for (const q of SEED_QUESTIONS) {
      const yId = yearIdMap.get(q.yearCode)!;
      const uId = unitIdMap.get(`${q.yearCode}-${q.unitNumber}`)!;
      await tx.execute(
        `INSERT INTO questions (
           academic_year_id, unit_id, category, difficulty, subtype, prompt, formula_latex,
           given_values_json, required_quantity, correct_answer, numerical_tolerance, expected_unit,
           options_json, pairs_json, explanation, step_by_step_json, status, created_by, approved_by
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'published', $17, $18
         )`,
        [
          yId,
          uId,
          q.category,
          q.difficulty,
          q.subtype ?? null,
          q.prompt,
          q.formulaLatex ?? null,
          JSON.stringify(q.givenValues ?? []),
          q.requiredQuantity ?? null,
          q.correctAnswer,
          q.numericalTolerance ?? 2.0,
          q.expectedUnit ?? null,
          JSON.stringify(q.options ?? []),
          JSON.stringify(q.pairs ?? []),
          q.explanation,
          JSON.stringify(q.stepByStep ?? []),
          facId,
          adminId,
        ]
      );
    }

    // Achievements
    const achievements = [
      ['FIRST_SPARK', 'First Quantum Spark', 'Complete your very first Physics Arena challenge.', 'challenges', 1, 'Zap'],
      ['STREAK_3', '3-Day Lab Streak', 'Stay active for 3 consecutive days in Asia/Kolkata.', 'streak', 3, 'Flame'],
      ['STREAK_7', '7-Day Momentum', 'Maintain a 7-day learning streak.', 'streak', 7, 'Award'],
      ['POINTS_1000', 'Kilopoint Scholar', 'Accumulate 1,000+ total points across challenges.', 'points', 1000, 'Trophy'],
      ['POINTS_2000', 'Relativistic Master', 'Accumulate 2,000+ total points in Physics Arena.', 'points', 2000, 'Star'],
      ['ACCURACY_90', 'Precision Experimenter', 'Achieve 90% or higher accuracy in a challenge.', 'accuracy', 90, 'Target'],
    ] as const;

    const achIdMap = new Map<string, number>();
    for (const a of achievements) {
      const id = await tx.insertReturningId(
        `INSERT INTO achievements (code, title, description, threshold_type, threshold_value, icon_name)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [a[0], a[1], a[2], a[3], a[4], a[5]]
      );
      achIdMap.set(a[0], id);
    }

    // Unlock initial achievements for top seeded students
    await tx.execute('INSERT INTO student_achievements (user_id, achievement_id) VALUES ($1, $2)', [
      studentUserIds[0],
      achIdMap.get('FIRST_SPARK')!,
    ]);
    await tx.execute('INSERT INTO student_achievements (user_id, achievement_id) VALUES ($1, $2)', [
      studentUserIds[0],
      achIdMap.get('STREAK_3')!,
    ]);
    await tx.execute('INSERT INTO student_achievements (user_id, achievement_id) VALUES ($1, $2)', [
      studentUserIds[0],
      achIdMap.get('POINTS_1000')!,
    ]);
    await tx.execute('INSERT INTO student_achievements (user_id, achievement_id) VALUES ($1, $2)', [
      studentUserIds[1],
      achIdMap.get('STREAK_7')!,
    ]);
    await tx.execute('INSERT INTO student_achievements (user_id, achievement_id) VALUES ($1, $2)', [
      studentUserIds[2],
      achIdMap.get('POINTS_2000')!,
    ]);

    // Sample historical completed sessions & points transactions
    const sampleHistory = [
      { sIdx: 0, yId: ug1Id, uId: unitIdMap.get('UG1-1')!, cat: 'physics_quiz', diff: 'easy', cnt: 10, c: 8, w: 2, u: 0, pts: 420, offset: '-2 days' },
      { sIdx: 0, yId: ug1Id, uId: unitIdMap.get('UG1-5')!, cat: 'equation_challenge', diff: 'medium', cnt: 10, c: 7, w: 2, u: 1, pts: 370, offset: '-1 days' },
      { sIdx: 0, yId: ug1Id, uId: unitIdMap.get('UG1-4')!, cat: 'true_false', diff: 'easy', cnt: 10, c: 7, w: 3, u: 0, pts: 380, offset: '-3 hours' },
      { sIdx: 1, yId: ug1Id, uId: unitIdMap.get('UG1-1')!, cat: 'numerical_challenge', diff: 'medium', cnt: 10, c: 8, w: 2, u: 0, pts: 420, offset: '-1 days' },
      { sIdx: 1, yId: ug1Id, uId: unitIdMap.get('UG1-3')!, cat: 'physics_quiz', diff: 'easy', cnt: 10, c: 9, w: 1, u: 0, pts: 460, offset: '-2 hours' },
      { sIdx: 2, yId: ug2Id, uId: unitIdMap.get('UG2-3')!, cat: 'physics_quiz', diff: 'medium', cnt: 10, c: 9, w: 1, u: 0, pts: 460, offset: '-4 hours' },
      { sIdx: 3, yId: ug3Id, uId: unitIdMap.get('UG3-1')!, cat: 'equation_challenge', diff: 'difficult', cnt: 10, c: 8, w: 2, u: 0, pts: 420, offset: '-5 hours' },
    ];

    for (const h of sampleHistory) {
      const sessionId = await tx.insertReturningId(
        `INSERT INTO challenge_sessions (
           user_id, academic_year_id, unit_id, category, difficulty, question_count, timer_seconds,
           is_daily, question_ids_json, started_at, submitted_at, status,
           correct_count, wrong_count, unanswered_count, academic_marks, max_academic_marks,
           points_awarded, accuracy_pct, time_taken_seconds
         ) VALUES (
           $1, $2, $3, $4, $5, $6, 15, 0, '[]',
           CURRENT_TIMESTAMP + $7::interval, CURRENT_TIMESTAMP + $7::interval, 'completed',
           $8, $9, $10, $11, $12, $13, $14, 118
         )
         RETURNING id`,
        [
          studentUserIds[h.sIdx],
          h.yId,
          h.uId,
          h.cat,
          h.diff,
          h.cnt,
          h.offset,
          h.c,
          h.w,
          h.u,
          h.c,
          h.cnt,
          h.pts,
          Math.round((h.c / h.cnt) * 1000) / 10,
        ]
      );
      await tx.execute(
        `INSERT INTO points_transactions (user_id, session_id, points, reason, kolkata_date, created_at)
         VALUES ($1, $2, $3, $4, $5::date, CURRENT_TIMESTAMP + $6::interval)`,
        [studentUserIds[h.sIdx], sessionId, h.pts, `Completed ${h.cat}`, todayKolkata, h.offset]
      );
    }

    // Learning Videos
    const videos = [
      [ug1Id, unitIdMap.get('UG1-1')!, 'Kepler Laws & Orbital Mechanics Visualized', 'Derivation of central-force conservation and planetary ellipses.', '14:20', 'https://www.youtube.com/embed/5c_lL6I3OaA', 'Mechanics'],
      [ug1Id, unitIdMap.get('UG1-4')!, 'Wave Interference & Michelson Interferometer', 'Coherent path difference, fringe shift, and precision metrology.', '18:05', 'https://www.youtube.com/embed/Iuv6hY6zsd0', 'Optics'],
      [ug2Id, unitIdMap.get('UG2-2')!, 'Maxwell Displacement Current & EM Waves', 'Connecting Gauss, Faraday, and Ampere-Maxwell equations into c = 1/sqrt(mu0 eps0).', '21:15', 'https://www.youtube.com/embed/K40lNL3KsJ4', 'Electrodynamics'],
      [ug3Id, unitIdMap.get('UG3-2')!, 'Bragg Diffraction & Reciprocal Lattice', 'X-ray crystallography and Miller planes in cubic crystals.', '16:45', 'https://www.youtube.com/embed/QHMzFUo0NL8', 'Solid State'],
    ] as const;
    for (const v of videos) {
      await tx.execute(
        `INSERT INTO videos (academic_year_id, unit_id, title, description, duration_label, video_url, topic_tag, created_by, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'published')`,
        [v[0], v[1], v[2], v[3], v[4], v[5], v[6], facId]
      );
    }

    // Announcements
    await tx.execute(
      `INSERT INTO announcements (title, body, target_year_id, priority, created_by)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        'Department Physics Olympiad — Weekly Leaderboard Cup',
        'Complete daily challenges across Mechanics, Optics, and Quantum Physics before Sunday 11:59 PM IST to qualify for the monthly honor roll.',
        null,
        'important',
        adminId,
      ]
    );
    await tx.execute(
      `INSERT INTO announcements (title, body, target_year_id, priority, created_by)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        'UG First Year Lab: Simple Pendulum & Optics Viva Prep',
        'Review Units 2 and 4 in the Interactive Physics Lab Simulations before next week’s internal practical evaluation.',
        ug1Id,
        'normal',
        facId,
      ]
    );

    // System Settings
    await tx.execute(
      `INSERT INTO system_settings (key, value_json)
       VALUES ('challenge_defaults', $1)
       ON CONFLICT (key) DO NOTHING`,
      [
        JSON.stringify({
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
        }),
      ]
    );
  });

  await applyStudyContentMigrations(db);
  await ensureTodayDailyChallenges(db);
}

export async function applyStudyContentMigrations(db: AppDatabase): Promise<void> {
  await applySoundNotesMigration(db);
  await applySoundDocumentImportMigration(db);
  await applyPhysicsChallengeQuestionsMigration(db);
  await applyPhysicsReferenceMigration(db);
}

export async function applyPhysicsChallengeQuestionsMigration(db: AppDatabase): Promise<void> {
  const migrationId = 'seed-equation-and-formula-challenge-questions-v1';
  if (
    await db.queryOne('SELECT 1 FROM content_migrations WHERE migration_id = $1', [migrationId])
  ) {
    return;
  }

  const years = await db.query<{ id: number; code: string }>('SELECT id, code FROM academic_years');
  const units = await db.query<{ id: number; academic_year_id: number; unit_number: number }>(
    'SELECT id, academic_year_id, unit_number FROM physics_units'
  );
  const yearIds = new Map(years.map((year) => [year.code, Number(year.id)]));
  if (yearIds.size === 0) return;
  const unitIds = new Map(
    units.map((unit) => [`${Number(unit.academic_year_id)}-${Number(unit.unit_number)}`, Number(unit.id)])
  );
  const faculty = await db.queryOne<{ id: number }>(
    `SELECT id FROM users WHERE role = 'faculty' ORDER BY id LIMIT 1`
  );
  const admin = await db.queryOne<{ id: number }>(
    `SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1`
  );

  await db.transaction(async (tx) => {
    for (const question of SEED_QUESTIONS.filter((item) =>
      ['equation_challenge', 'numerical_challenge', 'match_formula'].includes(item.category)
    )) {
      const yearId = yearIds.get(question.yearCode);
      if (yearId === undefined) continue;
      const unitId = unitIds.get(`${yearId}-${question.unitNumber}`);
      if (unitId === undefined) continue;
      if (faculty) {
        await tx.execute(
          `UPDATE questions SET status = 'published', approved_by = $1
           WHERE academic_year_id = $2 AND unit_id = $3 AND category = $4 AND prompt = $5
             AND status = 'draft' AND created_by = $6`,
          [
            admin?.id ?? null,
            yearId,
            unitId,
            question.category,
            question.prompt,
            faculty.id,
          ]
        );
      }
      await tx.execute(
        `INSERT INTO questions (
           academic_year_id, unit_id, category, difficulty, subtype, prompt, formula_latex,
           given_values_json, required_quantity, correct_answer, numerical_tolerance, expected_unit,
           options_json, pairs_json, explanation, step_by_step_json, status, created_by, approved_by
         )
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'published', $17, $18
         WHERE NOT EXISTS (
           SELECT 1 FROM questions
           WHERE academic_year_id = $1 AND unit_id = $2 AND category = $3 AND prompt = $6
         )`,
        [
          yearId,
          unitId,
          question.category,
          question.difficulty,
          question.subtype ?? null,
          question.prompt,
          question.formulaLatex ?? null,
          JSON.stringify(question.givenValues ?? []),
          question.requiredQuantity ?? null,
          question.correctAnswer,
          question.numericalTolerance ?? 2.0,
          question.expectedUnit ?? null,
          JSON.stringify(question.options ?? []),
          JSON.stringify(question.pairs ?? []),
          question.explanation,
          JSON.stringify(question.stepByStep ?? []),
          faculty?.id ?? null,
          admin?.id ?? null,
        ]
      );
    }

    await tx.execute(
      'INSERT INTO content_migrations (migration_id) VALUES ($1) ON CONFLICT (migration_id) DO NOTHING',
      [migrationId]
    );
  });
}

<<<<<<< HEAD
export async function applyPhysicsReferenceMigration(db: AppDatabase): Promise<void> {
  const migrationId = 'import-physics-arena-formula-equation-reference-v1';
  if (
    await db.queryOne('SELECT 1 FROM content_migrations WHERE migration_id = $1', [migrationId])
  ) {
    return;
  }
=======
export function applyPhysicsReferenceMigration(db: DatabaseSync): void {
  const migrationId = 'import-physics-arena-formula-equation-reference-v3';
  db.exec(`
    CREATE TABLE IF NOT EXISTS content_migrations (
      migration_id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  if (db.prepare('SELECT 1 FROM content_migrations WHERE migration_id = ?').get(migrationId)) return;
>>>>>>> 4de4f6f (Updated Physics Arena project)

  const years = await db.query<{ id: number; code: string }>(
    'SELECT id, code FROM academic_years ORDER BY sort_order, id'
  );
  const yearId = years.find((year) => year.code === 'UG1')?.id ?? years[0]?.id;
  if (yearId === undefined) return;
  const units = await db.query<{ id: number; academic_year_id: number; unit_number: number }>(
    `SELECT id, academic_year_id, unit_number
     FROM physics_units
     WHERE academic_year_id = $1
     ORDER BY unit_number, id`,
    [yearId]
  );
  if (units.length === 0) return;

<<<<<<< HEAD
  const faculty = await db.queryOne<{ id: number }>(
    `SELECT id FROM users WHERE role = 'faculty' ORDER BY id LIMIT 1`
  );
  const admin = await db.queryOne<{ id: number }>(
    `SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1`
  );
  const referenceQuestions = [...REFERENCE_EQUATION_QUESTIONS, ...REFERENCE_FORMULA_QUESTIONS];
=======
  const faculty = db.prepare(`SELECT id FROM users WHERE role = 'faculty' ORDER BY id LIMIT 1`).get() as
    | { id: number }
    | undefined;
  const admin = db.prepare(`SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1`).get() as
    | { id: number }
    | undefined;
  const referenceQuestions = [
    ...REFERENCE_EQUATION_QUESTIONS,
    ...REFERENCE_FORMULA_QUESTIONS,
    ...FORMULA_CHALLENGE_QUESTIONS,
  ];
>>>>>>> 4de4f6f (Updated Physics Arena project)

  await db.transaction(async (tx) => {
    for (const question of referenceQuestions) {
      const targetUnit =
        units.find((unit) => Number(unit.unit_number) === question.unitNumber) ?? units[0];
      if (!targetUnit) continue;
      await tx.execute(
        `INSERT INTO questions (
           academic_year_id, unit_id, category, difficulty, subtype, prompt, formula_latex,
           given_values_json, required_quantity, correct_answer, numerical_tolerance, expected_unit,
           options_json, pairs_json, explanation, step_by_step_json, status, created_by, approved_by
         )
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'published', $17, $18
         WHERE NOT EXISTS (
           SELECT 1 FROM questions
           WHERE academic_year_id = $1 AND unit_id = $2 AND category = $3 AND prompt = $6
         )`,
        [
          Number(yearId),
          Number(targetUnit.id),
          question.category,
          question.difficulty,
          question.subtype ?? null,
          question.prompt,
          question.formulaLatex ?? null,
          JSON.stringify(question.givenValues ?? []),
          question.requiredQuantity ?? null,
          question.correctAnswer,
          question.numericalTolerance ?? 2.0,
          question.expectedUnit ?? null,
          JSON.stringify(question.options ?? []),
          JSON.stringify(question.pairs ?? []),
          question.explanation,
          JSON.stringify(question.stepByStep ?? []),
          faculty?.id ?? null,
          admin?.id ?? null,
        ]
      );
    }

    await tx.execute(
      'INSERT INTO content_migrations (migration_id) VALUES ($1) ON CONFLICT (migration_id) DO NOTHING',
      [migrationId]
    );
  });
}

async function applySoundNotesMigration(db: AppDatabase): Promise<void> {
  const migrationId = 'replace-learning-notes-with-sound-docx-v1';
  const migrationAlreadyApplied = Boolean(
    await db.queryOne('SELECT 1 FROM content_migrations WHERE migration_id = $1', [migrationId])
  );

  const ug1Unit = await db.queryOne<{ id: number; learning_materials_json: string }>(
    `SELECT pu.id, pu.learning_materials_json
     FROM physics_units pu
     JOIN academic_years ay ON ay.id = pu.academic_year_id
     WHERE ay.code = 'UG1' AND pu.unit_number = 2`
  );
  if (!ug1Unit) return;

  const knownDefaultTitle = 'Sound and Rainbow Review Questions';
  const materials: unknown = JSON.parse(ug1Unit.learning_materials_json || '[]');
  if (!Array.isArray(materials)) {
    throw new Error(`Learning materials for UG1 Unit 2 (${ug1Unit.id}) are not a JSON array.`);
  }
  const retainedMaterials = materials.filter(
    (material) =>
      !(
        typeof material === 'object' &&
        material !== null &&
        'title' in material &&
        material.title === knownDefaultTitle &&
        'type' in material &&
        material.type === 'notes'
      )
  );
  if (migrationAlreadyApplied && retainedMaterials.length === materials.length) return;

  await db.transaction(async (tx) => {
    if (retainedMaterials.length !== materials.length) {
      await tx.execute(
        'UPDATE physics_units SET learning_materials_json = $1 WHERE id = $2',
        [JSON.stringify(retainedMaterials), Number(ug1Unit.id)]
      );
    }
    if (!migrationAlreadyApplied) {
      await tx.execute(
        'INSERT INTO content_migrations (migration_id) VALUES ($1) ON CONFLICT (migration_id) DO NOTHING',
        [migrationId]
      );
    }
  });
}

async function applySoundDocumentImportMigration(db: AppDatabase): Promise<void> {
  const migrationId = 'import-sound-docx-materials-and-question-drafts-v2';
  if (
    await db.queryOne('SELECT 1 FROM content_migrations WHERE migration_id = $1', [migrationId])
  ) {
    return;
  }

  const year = await db.queryOne<{ id: number }>(`SELECT id FROM academic_years WHERE code = 'UG1'`);
  if (!year) return;
  const admin = await db.queryOne<{ id: number }>(
    `SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1`
  );
  const faculty = await db.queryOne<{ id: number }>(
    `SELECT id FROM users WHERE user_code = 'FAC001'`
  );

  await db.transaction(async (tx) => {
    for (const topic of SOUND_DOCX_TOPICS) {
      await tx.execute(
        `INSERT INTO study_materials (
           academic_year_id, unit_id, semester, topic, title, summary, content,
           source_filename, file_type, status, uploaded_by, reviewed_by, reviewed_at
         ) VALUES ($1, NULL, NULL, $2, $3, $4, $5, 'Sound.docx', 'docx', 'published', $6, $7, CURRENT_TIMESTAMP)`,
        [
          Number(year.id),
          topic.topic,
          topic.title,
          topic.summary,
          topic.content,
          admin?.id ?? null,
          admin?.id ?? null,
        ]
      );
    }

    for (const question of SOUND_DOCX_QUESTIONS) {
      await tx.execute(
        `INSERT INTO question_import_drafts (
           academic_year_id, unit_id, semester, topic, category, difficulty, prompt,
           options_json, correct_answer, explanation, source_filename, status, uploaded_by
         ) VALUES ($1, NULL, NULL, $2, $3, NULL, $4, $5, NULL, NULL, 'Sound.docx', 'draft', $6)`,
        [
          Number(year.id),
          question.topic,
          question.category,
          question.prompt,
          JSON.stringify(question.options),
          admin?.id ?? null,
        ]
      );
    }

    if (faculty) {
      const units = await tx.query<{ id: number; unit_number: number }>(
        'SELECT id, unit_number FROM physics_units WHERE academic_year_id = $1',
        [Number(year.id)]
      );
      const unitIds = new Map(units.map((unit) => [Number(unit.unit_number), Number(unit.id)]));
      for (const question of SEED_QUESTIONS.filter((item) => item.yearCode === 'UG1')) {
        const unitId = unitIds.get(question.unitNumber);
        if (unitId) {
          await tx.execute(
            `UPDATE questions SET status = 'draft'
             WHERE academic_year_id = $1 AND unit_id = $2 AND created_by = $3
               AND prompt = $4 AND status = 'published'`,
            [Number(year.id), unitId, Number(faculty.id), question.prompt]
          );
        }
      }
    }

    await tx.execute(
      'INSERT INTO content_migrations (migration_id) VALUES ($1) ON CONFLICT (migration_id) DO NOTHING',
      [migrationId]
    );
  });
}

export async function ensureTodayDailyChallenges(db: DbClient): Promise<void> {
  const today = getKolkataDateKey();
  const existing = await db.queryOne<{ cnt: number }>(
    'SELECT COUNT(*) AS cnt FROM daily_challenges WHERE kolkata_date = $1::date',
    [today]
  );

  if (Number(existing?.cnt ?? 0) > 0) return;

  const pickIds = async (category: string, limit: number): Promise<number[]> => {
    const rows = await db.query<{ id: number }>(
      `SELECT id FROM questions WHERE category = $1 AND status = 'published' ORDER BY RANDOM() LIMIT $2`,
      [category, limit]
    );
    return rows.map((r) => Number(r.id));
  };

  const insertSql = `
    INSERT INTO daily_challenges (kolkata_date, daily_type, title, question_ids_json, reward_bonus, is_active)
    VALUES ($1::date, $2, $3, $4, $5, 1)
    ON CONFLICT (kolkata_date, daily_type) DO NOTHING
  `;

  const qIds = await pickIds('physics_quiz', 1);
  const eqIds = await pickIds('equation_challenge', 1);
  const numIds = await pickIds('numerical_challenge', 1);
  const fiveIds = await db.query<{ id: number }>(
    `SELECT id FROM questions
     WHERE category IN ('physics_quiz', 'true_false', 'equation_challenge') AND status = 'published'
     ORDER BY RANDOM() LIMIT 5`
  );

  if (qIds.length) {
    await db.execute(insertSql, [today, 'question', 'Daily Physics Question', JSON.stringify(qIds), 50]);
  }
  if (eqIds.length) {
    await db.execute(insertSql, [today, 'equation', 'Daily Equation Challenge', JSON.stringify(eqIds), 50]);
  }
  if (numIds.length) {
    await db.execute(insertSql, [today, 'numerical', 'Daily Numerical Problem', JSON.stringify(numIds), 75]);
  }
  if (fiveIds.length) {
    await db.execute(insertSql, [
      today,
      'five_quiz',
      'Daily Five-Question Sprint',
      JSON.stringify(fiveIds.map((r) => Number(r.id))),
      100,
    ]);
  }
}

async function ensureRequestedStudentAccount(db: AppDatabase): Promise<void> {
  const existing = await db.queryOne<{ id: number }>(
    `SELECT id FROM users WHERE UPPER(user_code) = 'BU240507'`
  );
  if (existing) return;

  const ug1 = await db.queryOne<{ id: number }>(
    `SELECT id FROM academic_years WHERE code = 'UG1' ORDER BY sort_order LIMIT 1`
  );
  if (!ug1) return;

  const code = 'BU240507';
  const dobHash = hashPassword('14/10/2006');
  try {
    await db.transaction(async (tx) => {
      const userId = await tx.insertReturningId(
        `INSERT INTO users (user_code, name, email, role, password_hash, must_change_password, is_active)
         VALUES ($1, $2, $3, 'student', $4, 1, 1)
         RETURNING id`,
        [code, `Student ${code}`, `${code.toLowerCase()}@college.edu`, dobHash]
      );
      await tx.execute(
        `INSERT INTO student_profiles (user_id, register_number, academic_year_id, dob_hash)
         VALUES ($1, $2, $3, $4)`,
        [userId, code, Number(ug1.id), dobHash]
      );
    });
  } catch {
    // Ignore concurrent creation conflict
  }
}
