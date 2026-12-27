import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import type { AddressInfo } from 'node:net';
import type { AuthenticatedRequest } from './auth.ts';
import { registerAiAdminRoutes } from './aiRoutes.ts';
import { createTestDb } from './testDb.ts';
import type { AuthUser } from '../../frontend/src/shared/types.ts';
import { createAuthMiddleware } from './auth.ts';

test('AI endpoints require admin auth and report missing OpenAI configuration', async (t) => {
  const previousKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  });

  const sqlite = new DatabaseSync(':memory:');
  const db = createTestDb(sqlite);
  sqlite.exec(`
    CREATE TABLE system_settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE ai_jobs (id INTEGER PRIMARY KEY, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE ai_usage_logs (
      job_id INTEGER PRIMARY KEY,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  const app = express();
  app.use(express.json());
  const admin: AuthUser = {
    id: 1,
    userCode: 'ADMIN001',
    name: 'Admin',
    email: 'admin@example.test',
    role: 'admin',
    mustChangePassword: false,
  };
  const requireAuth: ReturnType<typeof createAuthMiddleware> = async (req, _res, next) => {
    if (req.headers.authorization === 'Bearer test-admin') {
      (req as AuthenticatedRequest).authUser = admin;
    }
    next();
  };
  registerAiAdminRoutes(app, db, requireAuth);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
    await db.close();
  });
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const unauthorized = await fetch(`${baseUrl}/api/admin/ai/status`);
  assert.equal(unauthorized.status, 401);

  const statusResponse = await fetch(`${baseUrl}/api/admin/ai/status`, {
    headers: { Authorization: 'Bearer test-admin' },
  });
  assert.equal(statusResponse.status, 200);
  const status = (await statusResponse.json()) as Record<string, unknown>;
  assert.equal(status.configured, false);
  assert.equal('apiKey' in status, false);

  const conversationResponse = await fetch(`${baseUrl}/api/admin/ai/conversations`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer test-admin',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });
  assert.equal(conversationResponse.status, 503);
  const error = (await conversationResponse.json()) as { code: string };
  assert.equal(error.code, 'configuration_required');
});
