import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { AppDatabase, DbClient, ExecuteResult, SqlParam } from './db.ts';
import { signAuthToken } from './auth.ts';
import { registerRoutes } from './routes.ts';

function createRouteTestDb(): AppDatabase {
  const db: AppDatabase = {
    dialect: 'postgres',
    async query<T extends Record<string, unknown> = Record<string, unknown>>(): Promise<T[]> {
      return [];
    },
    async queryOne<T extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params?: readonly SqlParam[]
    ): Promise<T | undefined> {
      if (!sql.includes('FROM users u')) return undefined;
      const id = Number(params?.[0] ?? 1);
      return {
        id,
        user_code: id === 1 ? 'ADMIN001' : 'FAC001',
        name: id === 1 ? 'Test Admin' : 'Test Faculty',
        email: id === 1 ? 'admin@example.test' : 'faculty@example.test',
        role: id === 1 ? 'admin' : 'faculty',
        must_change_password: false,
        is_active: 1,
      } as unknown as T;
    },
    async execute<T extends Record<string, unknown> = Record<string, unknown>>(): Promise<ExecuteResult<T>> {
      return { rowCount: 0, rows: [] };
    },
    async insertReturningId(): Promise<number> {
      return 1;
    },
    async exec(): Promise<void> {},
    async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      return fn(db);
    },
    async close(): Promise<void> {},
  };
  return db;
}

test('project sync information is admin-only and does not expose remote URLs', async (t) => {
  const app = express();
  app.use(express.json());
  registerRoutes(app, createRouteTestDb());
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  });
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const anonymous = await fetch(`${baseUrl}/api/admin/project-sync`);
  assert.equal(anonymous.status, 401);

  const facultyToken = signAuthToken({ id: 2, role: 'faculty', userCode: 'FAC001' });
  const faculty = await fetch(`${baseUrl}/api/admin/project-sync`, {
    headers: { Authorization: `Bearer ${facultyToken}` },
  });
  assert.equal(faculty.status, 403);

  const adminToken = signAuthToken({ id: 1, role: 'admin', userCode: 'ADMIN001' });
  const admin = await fetch(`${baseUrl}/api/admin/project-sync`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(admin.status, 200);
  const data = (await admin.json()) as {
    remotes: Array<Record<string, unknown>>;
    activity: unknown[];
  };
  assert.equal(Array.isArray(data.remotes), true);
  assert.equal(Array.isArray(data.activity), true);
  for (const remote of data.remotes) {
    assert.equal('url' in remote, false);
    assert.equal('token' in remote, false);
  }
});
