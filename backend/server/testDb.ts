import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { AppDatabase, DbClient, ExecuteResult, SqlParam } from './db.ts';

/**
 * TEST-ONLY helper: adapts an in-memory SQLite database to the async AppDatabase
 * PostgreSQL interface so unit tests can exercise routes and services offline.
 * Never imported by production server code.
 */
function translatePgSqlToSqlite(
  sql: string,
  params: readonly SqlParam[] = []
): { sql: string; params: SQLInputValue[] } {
  let translated = sql
    .replace(/\bFOR\s+UPDATE(\s+SKIP\s+LOCKED)?/gi, '')
    .replace(/::\s*(date|timestamptz|timestamp|numeric|bigint|integer|text)\b/gi, '')
    .replace(/CURRENT_TIMESTAMP\s*-\s*INTERVAL\s*'1 hour'/gi, "datetime('now', '-1 hour')")
    .replace(/CURRENT_TIMESTAMP\s*\+\s*\$\d+/gi, "datetime('now')")
    .replace(/date_trunc\('month',\s*CURRENT_TIMESTAMP\)/gi, "datetime('now', 'start of month')")
    .replace(/to_char\(([^,]+),\s*'YYYY-MM'\)/gi, 'substr($1, 1, 7)')
    .replace(/\(([^()]+)::date\)/gi, 'date($1)')
    .replace(/\bdate\(([^()]+)\)/gi, 'date($1)')
    .replace(/\bEXCLUDED\./g, 'excluded.');

  // Replace PostgreSQL positional parameters ($1, $2, ...) with SQLite '?' in order of appearance,
  // duplicating parameter values when a placeholder is reused in the same query.
  const orderedParams: SQLInputValue[] = [];
  translated = translated.replace(/\$(\d+)/g, (_match, idxStr: string) => {
    const idx = Number(idxStr) - 1;
    const val = params[idx];
    if (val === undefined || val === null) {
      orderedParams.push(null);
    } else if (typeof val === 'boolean') {
      orderedParams.push(val ? 1 : 0);
    } else {
      orderedParams.push(val);
    }
    return '?';
  });

  // SQLite does not support returning rows on some statements unless written directly,
  // and `date(cs.submitted_at)` works directly when submitted_at is SQLite text.
  translated = translated.replace(/(\b[a-zA-Z_]+\.submitted_at)\s*::\s*date/gi, 'date($1)');

  return { sql: translated, params: orderedParams };
}

function wrapSqliteClient(sqlite: DatabaseSync): DbClient {
  return {
    dialect: 'postgres',
    async query<T extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params: readonly SqlParam[] = []
    ): Promise<T[]> {
      const converted = translatePgSqlToSqlite(sql, params);
      return sqlite.prepare(converted.sql).all(...converted.params) as T[];
    },
    async queryOne<T extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params: readonly SqlParam[] = []
    ): Promise<T | undefined> {
      const converted = translatePgSqlToSqlite(sql, params);
      return sqlite.prepare(converted.sql).get(...converted.params) as T | undefined;
    },
    async execute<T extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params: readonly SqlParam[] = []
    ): Promise<ExecuteResult<T>> {
      const hasReturning = /\bRETURNING\b/i.test(sql);
      const converted = translatePgSqlToSqlite(sql, params);
      if (hasReturning) {
        const rows = sqlite.prepare(converted.sql).all(...converted.params) as T[];
        return { rowCount: rows.length, rows };
      }
      const res = sqlite.prepare(converted.sql).run(...converted.params);
      return { rowCount: Number(res.changes ?? 0), rows: [] };
    },
    async insertReturningId(sql: string, params: readonly SqlParam[] = []): Promise<number> {
      const stripped = sql.replace(/\s+RETURNING\s+id\s*$/i, '');
      const converted = translatePgSqlToSqlite(stripped, params);
      const res = sqlite.prepare(converted.sql).run(...converted.params);
      return Number(res.lastInsertRowid);
    },
    async exec(sql: string): Promise<void> {
      sqlite.exec(sql);
    },
  };
}

export function createTestDb(sqlite: DatabaseSync): AppDatabase {
  const base = wrapSqliteClient(sqlite);
  return {
    ...base,
    async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(base);
        sqlite.exec('COMMIT');
        return result;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    async close(): Promise<void> {
      sqlite.close();
    },
  };
}
