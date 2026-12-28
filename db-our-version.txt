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

/**
 * Checks whether an error is a PostgreSQL foreign key violation (code 23503).
 */
export function isForeignKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { code?: string }).code === '23503';
}

function normalizeParams(params?: readonly SqlParam[]): Array<string | number | boolean | null> {
  if (!params) return [];
  return params.map((value) => (value === undefined ? null : value));
}

function resolveSslOption(connectionString: string): false | { rejectUnauthorized: boolean } {
  const override = process.env.DATABASE_SSL?.trim().toLowerCase();
  if (override === 'false' || override === '0' || override === 'disable') return false;
  if (override === 'true' || override === '1' || override === 'require') {
    return { rejectUnauthorized: false };
  }
  try {
    const parsed = new URL(connectionString);
    const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    return isLocal ? false : { rejectUnauthorized: false };
  } catch {
    return { rejectUnauthorized: false };
  }
}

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
