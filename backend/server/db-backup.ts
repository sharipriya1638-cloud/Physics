import fs from 'node:fs';
import path from 'node:path';
import { Pool, types, type PoolClient, type QueryResultRow } from 'pg';
import type { AuthUser } from '../../frontend/src/shared/types.ts';

// Keep DATE columns as clean 'YYYY-MM-DD' strings (avoid local timezone shift).
types.setTypeParser(1082, (val: string) => val);

// Parse BIGINT (int8) safely into JS numbers so IDs, COUNT(*), and SUM(*) match JSON expectations.
types.setTypeParser(20, (val: string) => {
  const num = Number(val);
  return Number.isSafeInteger(num) ? num : val;
});

// Normalize TIMESTAMPTZ / TIMESTAMP values to UTC ISO-8601 strings.
types.setTypeParser(1184, (val: string) => {
  const ms = Date.parse(val);
  return Number.isNaN(ms) ? val : new Date(ms).toISOString();
});
types.setTypeParser(1114, (val: string) => {
  const normalized = val.includes('T') ? val : val.replace(' ', 'T');
  const ms = Date.parse(normalized.endsWith('Z') ? normalized : `${normalized}Z`);
  return Number.isNaN(ms) ? val : new Date(ms).toISOString();
});

export type SqlParam = string | number | boolean | null | undefined;

export interface ExecuteResult<T extends QueryResultRow = QueryResultRow> {
  rowCount: number;
  rows: T[];
}

export interface DbClient {
  readonly dialect: 'postgres';
  query<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlParam[]
  ): Promise<T[]>;
  queryOne<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlParam[]
  ): Promise<T | undefined>;
  execute<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlParam[]
  ): Promise<ExecuteResult<T>>;
  insertReturningId(sql: string, params?: readonly SqlParam[]): Promise<number>;
  exec(sql: string): Promise<void>;
}

export interface AppDatabase extends DbClient {
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/**
 * Checks whether an error is a PostgreSQL UNIQUE violation (code 23505).
 */
export function isUniqueConstraintError(err: unknown, hints?: string[]): boolean {
  if (!err || typeof err !== 'object') return false;
  const pgErr = err as { code?: string; constraint?: string; detail?: string; message?: string };
  if (pgErr.code !== '23505') return false;
  if (!hints || hints.length === 0) return true;
  const haystack = `${pgErr.constraint ?? ''} ${pgErr.detail ?? ''} ${pgErr.message ?? ''}`.toLowerCase();
  return hints.some((hint) => haystack.includes(hint.toLowerCase()));
}

<<<<<<< HEAD
/**
 * Checks whether an error is a PostgreSQL foreign key violation (code 23503).
 */
export function isForeignKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { code?: string }).code === '23503';
}
=======
    CREATE TABLE IF NOT EXISTS student_profiles (
      user_id INTEGER PRIMARY KEY,
      register_number TEXT NOT NULL UNIQUE,
      department TEXT,
      academic_year_id INTEGER NOT NULL,
      dob_hash TEXT NOT NULL,
      total_points INTEGER NOT NULL DEFAULT 0,
      current_streak INTEGER NOT NULL DEFAULT 0,
      longest_streak INTEGER NOT NULL DEFAULT 0,
      last_active_date TEXT,
      total_challenges INTEGER NOT NULL DEFAULT 0,
      total_correct INTEGER NOT NULL DEFAULT 0,
      total_answered INTEGER NOT NULL DEFAULT 0,
      coins INTEGER NOT NULL DEFAULT 500 CHECK (coins >= 0),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id)
    );
>>>>>>> 4de4f6f (Updated Physics Arena project)

function normalizeParams(params?: readonly SqlParam[]): Array<string | number | boolean | null> {
  if (!params) return [];
  return params.map((value) => (value === undefined ? null : value));
}

<<<<<<< HEAD
function resolveSslOption(connectionString: string): false | { rejectUnauthorized: boolean } {
  const override = process.env.DATABASE_SSL?.trim().toLowerCase();
  if (override === 'false' || override === '0' || override === 'disable') return false;
  if (override === 'true' || override === '1' || override === 'require') {
    return { rejectUnauthorized: false };
=======
    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL,
      unit_id INTEGER NOT NULL,
      category TEXT NOT NULL CHECK (category IN (
        'physics_quiz',
        'equation_challenge',
        'numerical_challenge',
        'true_false',
        'match_formula',
        'abbreviation'
      )),
      difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'difficult')),
      subtype TEXT,
      prompt TEXT NOT NULL,
      formula_latex TEXT,
      given_values_json TEXT NOT NULL DEFAULT '[]',
      required_quantity TEXT,
      correct_answer TEXT NOT NULL,
      numerical_tolerance REAL NOT NULL DEFAULT 2.0,
      expected_unit TEXT,
      options_json TEXT NOT NULL DEFAULT '[]',
      pairs_json TEXT NOT NULL DEFAULT '[]',
      explanation TEXT NOT NULL,
      step_by_step_json TEXT NOT NULL DEFAULT '[]',
      image_url TEXT,
      status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'pending_approval', 'published')),
      created_by INTEGER,
      approved_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (unit_id) REFERENCES physics_units(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS study_materials (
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
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
      uploaded_by INTEGER,
      reviewed_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_at TEXT,
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (unit_id) REFERENCES physics_units(id) ON DELETE SET NULL,
      FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS question_import_drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL,
      unit_id INTEGER,
      semester TEXT,
      topic TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('physics_quiz', 'true_false')),
      difficulty TEXT CHECK (difficulty IN ('easy', 'medium', 'difficult')),
      prompt TEXT NOT NULL,
      options_json TEXT NOT NULL,
      correct_answer TEXT,
      explanation TEXT,
      source_filename TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'rejected')),
      published_question_id INTEGER,
      uploaded_by INTEGER,
      reviewed_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_at TEXT,
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (unit_id) REFERENCES physics_units(id) ON DELETE SET NULL,
      FOREIGN KEY (published_question_id) REFERENCES questions(id) ON DELETE SET NULL,
      FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS document_imports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      file_type TEXT NOT NULL,
      academic_year_id INTEGER NOT NULL,
      unit_id INTEGER NOT NULL,
      category TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      uploaded_by INTEGER NOT NULL,
      extracted_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'published')),
      raw_preview_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id),
      FOREIGN KEY (unit_id) REFERENCES physics_units(id),
      FOREIGN KEY (uploaded_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS challenge_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      academic_year_id INTEGER NOT NULL,
      unit_id INTEGER,
      category TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      question_count INTEGER NOT NULL,
      timer_seconds INTEGER NOT NULL,
      is_daily INTEGER NOT NULL DEFAULT 0,
      daily_type TEXT,
      question_ids_json TEXT NOT NULL,
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      submitted_at TEXT,
      status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
      correct_count INTEGER NOT NULL DEFAULT 0,
      wrong_count INTEGER NOT NULL DEFAULT 0,
      unanswered_count INTEGER NOT NULL DEFAULT 0,
      academic_marks INTEGER NOT NULL DEFAULT 0,
      max_academic_marks INTEGER NOT NULL DEFAULT 0,
      points_awarded INTEGER NOT NULL DEFAULT 0,
      accuracy_pct REAL NOT NULL DEFAULT 0,
      time_taken_seconds INTEGER NOT NULL DEFAULT 0,
      client_submission_id TEXT,
      source_platform TEXT NOT NULL DEFAULT 'web',
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id),
      FOREIGN KEY (unit_id) REFERENCES physics_units(id)
    );

    CREATE TABLE IF NOT EXISTS student_answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      question_id INTEGER NOT NULL,
      selected_answer TEXT NOT NULL DEFAULT '',
      is_correct INTEGER NOT NULL DEFAULT 0,
      answer_status TEXT NOT NULL CHECK (answer_status IN ('correct', 'wrong', 'unanswered')),
      time_spent_seconds INTEGER NOT NULL DEFAULT 0,
      points_earned INTEGER NOT NULL DEFAULT 0,
      UNIQUE (session_id, question_id),
      FOREIGN KEY (session_id) REFERENCES challenge_sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS challenge_hint_purchases (
      user_id INTEGER NOT NULL,
      session_id INTEGER NOT NULL,
      question_id INTEGER NOT NULL,
      coins_spent INTEGER NOT NULL DEFAULT 50 CHECK (coins_spent > 0),
      purchased_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (session_id, question_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (session_id) REFERENCES challenge_sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS points_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      session_id INTEGER,
      daily_challenge_id INTEGER,
      points INTEGER NOT NULL,
      reason TEXT NOT NULL,
      kolkata_date TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (session_id) REFERENCES challenge_sessions(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS daily_challenges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kolkata_date TEXT NOT NULL,
      daily_type TEXT NOT NULL CHECK (daily_type IN ('question', 'equation', 'numerical', 'five_quiz')),
      title TEXT NOT NULL,
      question_ids_json TEXT NOT NULL,
      reward_bonus INTEGER NOT NULL DEFAULT 50,
      published_by INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1,
      UNIQUE (kolkata_date, daily_type)
    );

    CREATE TABLE IF NOT EXISTS achievements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      threshold_type TEXT NOT NULL,
      threshold_value INTEGER NOT NULL,
      icon_name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS student_achievements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      achievement_id INTEGER NOT NULL,
      unlocked_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (user_id, achievement_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (achievement_id) REFERENCES achievements(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS videos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL,
      unit_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      duration_label TEXT NOT NULL DEFAULT '12:40',
      video_url TEXT NOT NULL,
      topic_tag TEXT NOT NULL DEFAULT 'Lecture',
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id),
      FOREIGN KEY (unit_id) REFERENCES physics_units(id)
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      target_year_id INTEGER,
      priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'important')),
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS password_reset_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      reset_token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS simulation_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      sim_id TEXT NOT NULL,
      completed_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (user_id, sim_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_by INTEGER NOT NULL,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_type TEXT NOT NULL CHECK (job_type IN (
        'assistant',
        'question_generation',
        'document_analysis',
        'performance',
        'recommendations',
        'report'
      )),
      status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
      requested_by INTEGER NOT NULL,
      conversation_id INTEGER,
      input_json TEXT NOT NULL,
      result_json TEXT,
      error_code TEXT,
      error_message TEXT,
      model TEXT,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL,
      cancel_requested INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      started_at TEXT,
      completed_at TEXT,
      FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS ai_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL,
      original_filename TEXT NOT NULL,
      file_hash TEXT NOT NULL,
      file_type TEXT NOT NULL,
      extracted_characters INTEGER NOT NULL DEFAULT 0,
      uploaded_by INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (job_id) REFERENCES ai_jobs(id) ON DELETE CASCADE,
      FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_generated_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL,
      document_id INTEGER,
      source TEXT NOT NULL CHECK (source IN ('generated', 'document')),
      academic_year_id INTEGER NOT NULL,
      unit_id INTEGER NOT NULL,
      question_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'rejected')),
      duplicate_of INTEGER,
      created_by INTEGER NOT NULL,
      published_question_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_at TEXT,
      FOREIGN KEY (job_id) REFERENCES ai_jobs(id) ON DELETE CASCADE,
      FOREIGN KEY (document_id) REFERENCES ai_documents(id) ON DELETE SET NULL,
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (unit_id) REFERENCES physics_units(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (published_question_id) REFERENCES questions(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS ai_usage_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL UNIQUE,
      model TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (job_id) REFERENCES ai_jobs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_recommendations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL,
      student_user_id INTEGER NOT NULL,
      unit_id INTEGER NOT NULL,
      recommendation_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'disabled')),
      baseline_accuracy REAL NOT NULL DEFAULT 0,
      reviewed_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_at TEXT,
      FOREIGN KEY (job_id) REFERENCES ai_jobs(id) ON DELETE CASCADE,
      FOREIGN KEY (student_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (unit_id) REFERENCES physics_units(id) ON DELETE CASCADE,
      FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_questions_lookup ON questions(academic_year_id, unit_id, category, difficulty, status);
    CREATE INDEX IF NOT EXISTS idx_study_materials_year_status ON study_materials(academic_year_id, status);
    CREATE INDEX IF NOT EXISTS idx_question_import_status ON question_import_drafts(status, academic_year_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON challenge_sessions(user_id, status, submitted_at);
    CREATE INDEX IF NOT EXISTS idx_points_user_date ON points_transactions(user_id, kolkata_date);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_jobs_status_created ON ai_jobs(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_jobs_requester_created ON ai_jobs(requested_by, created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_messages_conversation ON ai_messages(conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_questions_review ON ai_generated_questions(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_recommendations_review ON ai_recommendations(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_recommendations_student ON ai_recommendations(student_user_id, unit_id);
  `);

  const videoCols = db.prepare(`PRAGMA table_info(videos)`).all() as Array<{ name: string }>;
  if (!videoCols.some((column) => column.name === 'status')) {
    db.exec(`ALTER TABLE videos ADD COLUMN status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published'));`);
>>>>>>> 4de4f6f (Updated Physics Arena project)
  }
  try {
    const parsed = new URL(connectionString);
    const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    return isLocal ? false : { rejectUnauthorized: false };
  } catch {
    return { rejectUnauthorized: false };
  }
}

<<<<<<< HEAD
function wrapPoolClient(client: Pick<Pool | PoolClient, 'query'>): DbClient {
  return {
    dialect: 'postgres',
    async query<T extends QueryResultRow = Record<string, unknown>>(
      sql: string,
      params?: readonly SqlParam[]
    ): Promise<T[]> {
      const result = await client.query<T>(sql, normalizeParams(params));
      return result.rows;
    },
    async queryOne<T extends QueryResultRow = Record<string, unknown>>(
      sql: string,
      params?: readonly SqlParam[]
    ): Promise<T | undefined> {
      const result = await client.query<T>(sql, normalizeParams(params));
      return result.rows[0];
    },
    async execute<T extends QueryResultRow = Record<string, unknown>>(
      sql: string,
      params?: readonly SqlParam[]
    ): Promise<ExecuteResult<T>> {
      const result = await client.query<T>(sql, normalizeParams(params));
      return { rowCount: result.rowCount ?? 0, rows: result.rows };
    },
    async insertReturningId(sql: string, params?: readonly SqlParam[]): Promise<number> {
      const result = await client.query<{ id: number | string }>(sql, normalizeParams(params));
      const row = result.rows[0];
      if (!row || row.id === undefined || row.id === null) {
        throw new Error('INSERT query did not return an id column.');
=======
  // Safe migration for existing SQLite databases created before client_submission_id
  const sessionCols = db.prepare(`PRAGMA table_info(challenge_sessions)`).all() as Array<{ name: string }>;
  const colNames = new Set(sessionCols.map((c) => c.name));
  if (!colNames.has('client_submission_id')) {
    db.exec(`ALTER TABLE challenge_sessions ADD COLUMN client_submission_id TEXT;`);
  }
  if (!colNames.has('source_platform')) {
    db.exec(`ALTER TABLE challenge_sessions ADD COLUMN source_platform TEXT NOT NULL DEFAULT 'web';`);
  }
  const studentProfileCols = db.prepare(`PRAGMA table_info(student_profiles)`).all() as Array<{ name: string }>;
  if (!studentProfileCols.some((column) => column.name === 'department')) {
    db.exec(`ALTER TABLE student_profiles ADD COLUMN department TEXT;`);
  }
  if (!studentProfileCols.some((column) => column.name === 'coins')) {
    db.exec(`ALTER TABLE student_profiles ADD COLUMN coins INTEGER NOT NULL DEFAULT 500 CHECK (coins >= 0);`);
  }
  const userCols = db.prepare(`PRAGMA table_info(users)`).all() as Array<{ name: string }>;
  if (!userCols.some((column) => column.name === 'password_changed_at')) {
    db.exec(`ALTER TABLE users ADD COLUMN password_changed_at TEXT;`);
  }
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS users_password_changed_at_insert
    AFTER INSERT ON users
    WHEN NEW.password_changed_at IS NULL
    BEGIN
      UPDATE users SET password_changed_at = datetime('now') WHERE id = NEW.id;
    END;
  `);
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_client_sub
    ON challenge_sessions(user_id, client_submission_id)
    WHERE client_submission_id IS NOT NULL;
  `);

  const physicsUnitsTable = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'physics_units'`)
    .get() as { sql: string } | undefined;
  if (physicsUnitsTable?.sql.includes('unit_number BETWEEN 1 AND 5')) {
    db.exec('PRAGMA foreign_keys = OFF;');
    let transactionStarted = false;
    try {
      db.exec('BEGIN IMMEDIATE;');
      transactionStarted = true;
      db.exec(`
        CREATE TABLE physics_units_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          academic_year_id INTEGER NOT NULL,
          unit_number INTEGER NOT NULL CHECK (unit_number >= 1),
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          syllabus TEXT NOT NULL DEFAULT '',
          learning_materials_json TEXT NOT NULL DEFAULT '[]',
          is_hidden INTEGER NOT NULL DEFAULT 0,
          UNIQUE (academic_year_id, unit_number),
          FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE
        );
        INSERT INTO physics_units_new (
          id, academic_year_id, unit_number, name, description, syllabus, learning_materials_json,
          is_hidden
        )
        SELECT id, academic_year_id, unit_number, name, description, syllabus, learning_materials_json,
               0
        FROM physics_units;
        DROP TABLE physics_units;
        ALTER TABLE physics_units_new RENAME TO physics_units;
      `);
      db.exec('COMMIT;');
      transactionStarted = false;
    } catch (error) {
      if (transactionStarted) {
        db.exec('ROLLBACK;');
>>>>>>> 4de4f6f (Updated Physics Arena project)
      }
      return Number(row.id);
    },
    async exec(sql: string): Promise<void> {
      await client.query(sql);
    },
  };
}

let dbInstance: AppDatabase | null = null;

export function createPostgresDb(connectionString: string): AppDatabase {
  const pool = new Pool({
    connectionString,
    ssl: resolveSslOption(connectionString),
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  pool.on('error', (err) => {
    console.error('Unexpected PostgreSQL pool error:', err.message);
  });

  const base = wrapPoolClient(pool);
  return {
    ...base,
    async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(wrapPoolClient(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Ignore rollback failure so the original error propagates.
        }
        throw err;
      } finally {
        client.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}

export function getDb(): AppDatabase {
  if (dbInstance) return dbInstance;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is missing. Copy backend/.env.example to backend/.env, then set DATABASE_URL ' +
        'to the full PostgreSQL connection URI from Supabase Dashboard -> Project Settings -> Database -> Connection string ' +
        '(format: postgresql://user:password@host:port/database). Do not use the Supabase API URL or an API key.'
    );
  }
  dbInstance = createPostgresDb(connectionString);
  return dbInstance;
}

export async function closeDb(): Promise<void> {
  if (!dbInstance) return;
  const instance = dbInstance;
  dbInstance = null;
  await instance.close();
}

/**
 * Verifies the database connection and optionally runs supabase/migrations/0001_initial_schema.sql
 * when AUTO_RUN_MIGRATIONS=true.
 */
export async function initDatabase(db: AppDatabase): Promise<void> {
  await db.queryOne('SELECT 1 AS ok');

  const autoMigrate = process.env.AUTO_RUN_MIGRATIONS?.trim().toLowerCase() === 'true';
  if (autoMigrate) {
    const migrationPath = path.resolve(process.cwd(), 'supabase', 'migrations', '0001_initial_schema.sql');
    if (fs.existsSync(migrationPath)) {
      const sql = fs.readFileSync(migrationPath, 'utf8');
      await db.exec(sql);
      return;
    }
  }

  const check = await db.queryOne<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'users'
     ) AS exists`
  );
  if (!check?.exists) {
    throw new Error(
      'Supabase database schema is missing. Run supabase/migrations/0001_initial_schema.sql ' +
        'in the Supabase SQL Editor (or set AUTO_RUN_MIGRATIONS=true).'
    );
  }
}

export async function writeAuditLog(
  db: DbClient,
  entry: {
    userId?: number | null;
    action: string;
    entityType: string;
    entityId?: string | number | null;
    details?: string;
    ipAddress?: string;
  }
): Promise<void> {
  await db.execute(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      entry.userId ?? null,
      entry.action,
      entry.entityType,
      entry.entityId != null ? String(entry.entityId) : null,
      entry.details ?? '',
      entry.ipAddress ?? '',
    ]
  );
}

/**
 * Helper to fetch a full AuthUser record from PostgreSQL.
 */
export async function getAuthUserById(db: DbClient, id: number): Promise<AuthUser | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    `SELECT u.id, u.user_code, u.name, u.email, u.role, u.must_change_password, u.is_active,
            sp.register_number, sp.academic_year_id, ay.name AS academic_year_name,
            COALESCE(fp.department, sp.department) AS department,
            fp.designation, fp.assigned_year_ids_json, fp.assigned_unit_ids_json
     FROM users u
     LEFT JOIN student_profiles sp ON sp.user_id = u.id
     LEFT JOIN academic_years ay ON ay.id = sp.academic_year_id
     LEFT JOIN faculty_profiles fp ON fp.user_id = u.id
     WHERE u.id = $1 AND u.is_active = 1`,
    [id]
  );

  if (!row) return null;

  return {
    id: Number(row.id),
    userCode: String(row.user_code),
    name: String(row.name),
    email: String(row.email),
    role: row.role as AuthUser['role'],
    mustChangePassword: Boolean(row.must_change_password),
    registerNumber: row.register_number ? String(row.register_number) : undefined,
    academicYearId: row.academic_year_id ? Number(row.academic_year_id) : undefined,
    academicYearName: row.academic_year_name ? String(row.academic_year_name) : undefined,
    department: row.department ? String(row.department) : undefined,
    designation: row.designation ? String(row.designation) : undefined,
    assignedYearIds: row.assigned_year_ids_json
      ? (JSON.parse(String(row.assigned_year_ids_json)) as number[])
      : undefined,
    assignedUnitIds: row.assigned_unit_ids_json
      ? (JSON.parse(String(row.assigned_unit_ids_json)) as number[])
      : undefined,
  };
}
