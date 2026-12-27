import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import type { AddressInfo } from 'node:net';
import { registerRoutes } from './routes.ts';
import { signAuthToken, verifyPassword } from './auth.ts';
import { createTestDb } from './testDb.ts';

test('empty database setup requires the configured passcode and creates one admin', async (t) => {
  const previousPasscode = process.env.ADMIN_DEFAULT_PASSCODE;
  process.env.ADMIN_DEFAULT_PASSCODE = 'test-first-admin-setup-key';

  const db = new DatabaseSync(':memory:');
  const appDb = createTestDb(db);
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      must_change_password INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_login_at TEXT
    );
    CREATE TABLE student_profiles (
      user_id INTEGER PRIMARY KEY,
      register_number TEXT,
      academic_year_id INTEGER,
      department TEXT
    );
    CREATE TABLE academic_years (
      id INTEGER PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE physics_units (
      id INTEGER PRIMARY KEY,
      academic_year_id INTEGER NOT NULL,
      unit_number INTEGER NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      syllabus TEXT NOT NULL DEFAULT '',
      learning_materials_json TEXT NOT NULL DEFAULT '[]',
      is_hidden INTEGER NOT NULL DEFAULT 0,
      UNIQUE (academic_year_id, unit_number)
    );
    CREATE TABLE faculty_profiles (
      user_id INTEGER PRIMARY KEY,
      department TEXT,
      designation TEXT,
      assigned_year_ids_json TEXT,
      assigned_unit_ids_json TEXT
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
    CREATE TABLE questions (
      id INTEGER PRIMARY KEY,
      academic_year_id INTEGER NOT NULL,
      unit_id INTEGER NOT NULL,
      status TEXT NOT NULL
    );
    CREATE TABLE system_settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
    CREATE TABLE study_materials (academic_year_id INTEGER NOT NULL, unit_id INTEGER);
    CREATE TABLE question_import_drafts (academic_year_id INTEGER NOT NULL, unit_id INTEGER);
    CREATE TABLE ai_generated_questions (academic_year_id INTEGER NOT NULL, unit_id INTEGER);
    CREATE TABLE challenge_sessions (
      id INTEGER PRIMARY KEY,
      academic_year_id INTEGER NOT NULL,
      unit_id INTEGER
    );
    CREATE TABLE videos (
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
      status TEXT NOT NULL DEFAULT 'draft'
    );
    CREATE TABLE document_imports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      file_type TEXT NOT NULL,
      academic_year_id INTEGER NOT NULL,
      unit_id INTEGER NOT NULL,
      category TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      uploaded_by INTEGER NOT NULL,
      extracted_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft',
      raw_preview_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id),
      FOREIGN KEY (unit_id) REFERENCES physics_units(id),
      FOREIGN KEY (uploaded_by) REFERENCES users(id)
    );
  `);
  db.prepare('INSERT INTO academic_years (id, code, name) VALUES (1, ?, ?)').run('UG1', 'First Year');
  db.prepare('INSERT INTO physics_units (id, academic_year_id, unit_number, name) VALUES (10, 1, 1, ?)').run('Mechanics');

  const app = express();
  app.use(express.json());
  registerRoutes(app, appDb);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
    db.close();
    if (previousPasscode === undefined) delete process.env.ADMIN_DEFAULT_PASSCODE;
    else process.env.ADMIN_DEFAULT_PASSCODE = previousPasscode;
  });
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const statusBefore = await fetch(`${baseUrl}/api/auth/admin-status`);
  assert.deepEqual(await statusBefore.json(), {
    claimed: false,
    envConfigured: true,
    adminExists: false,
  });

  const invalidSetup = await fetch(`${baseUrl}/api/auth/claim-admin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Test Admin',
      email: 'admin@example.test',
      password: 'strong-local-password',
      setupKey: 'incorrect-key',
    }),
  });
  assert.equal(invalidSetup.status, 403);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users').get()?.count, 0);

  const setup = await fetch(`${baseUrl}/api/auth/claim-admin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Test Admin',
      email: 'admin@example.test',
      password: 'strong-local-password',
      setupKey: 'test-first-admin-setup-key',
    }),
  });
  assert.equal(setup.status, 200);
  const response = (await setup.json()) as { token: string; user: { userCode: string; role: string } };
  assert.equal(response.user.userCode, 'ADMIN001');
  assert.equal(response.user.role, 'admin');
  const row = db.prepare('SELECT password_hash FROM users WHERE id = 1').get() as { password_hash: string };
  assert.equal(verifyPassword('strong-local-password', row.password_hash), true);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users').get()?.count, 1);

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userCode: 'ADMIN001', password: 'strong-local-password' }),
  });
  assert.equal(login.status, 200);

  const invalidUploadForm = new FormData();
  invalidUploadForm.set('academicYearId', '1');
  invalidUploadForm.set('unitId', '999');
  invalidUploadForm.set('category', 'physics_quiz');
  invalidUploadForm.set('difficulty', 'medium');
  invalidUploadForm.set(
    'file',
    new Blob(['1. What produces sound?\nA) Vibrations\nB) Light\nAnswer: A'], { type: 'text/plain' }),
    'questions.txt'
  );
  const invalidUpload = await fetch(`${baseUrl}/api/documents/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${response.token}` },
    body: invalidUploadForm,
  });
  assert.equal(invalidUpload.status, 400);
  assert.match(String((await invalidUpload.json() as { error: string }).error), /physics unit/i);

  const validUploadForm = new FormData();
  validUploadForm.set('academicYearId', '1');
  validUploadForm.set('unitId', '10');
  validUploadForm.set('category', 'physics_quiz');
  validUploadForm.set('difficulty', 'easy');
  validUploadForm.set(
    'file',
    new Blob(['1. What produces sound?\nA) Vibrations\nB) Light\nAnswer: A'], { type: 'text/plain' }),
    'questions.txt'
  );
  const validUpload = await fetch(`${baseUrl}/api/documents/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${response.token}` },
    body: validUploadForm,
  });
  assert.equal(validUpload.status, 200);
  const validUploadResult = (await validUpload.json()) as { importId: number; questions: Array<{ valid: boolean }> };
  assert.equal(validUploadResult.questions.length, 1);
  assert.equal(validUploadResult.questions[0].valid, true);

  const createYear = await fetch(`${baseUrl}/api/admin/years`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${response.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ code: 'UG2', name: 'Second Year', description: 'Second academic year' }),
  });
  assert.equal(createYear.status, 201);
  const yearResponse = (await createYear.json()) as { id: number; sortOrder: number };
  assert.equal(yearResponse.sortOrder, 2);

  const duplicateYear = await fetch(`${baseUrl}/api/admin/years`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${response.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ code: 'UG2', name: 'Duplicate Year' }),
  });
  assert.equal(duplicateYear.status, 409);

  const createUnit = await fetch(`${baseUrl}/api/v1/admin/units`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${response.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      academicYearId: yearResponse.id,
      unitNumber: 1,
      name: 'Waves and Oscillations',
      description: 'Unit description',
      syllabus: 'Unit syllabus',
    }),
  });
  assert.equal(createUnit.status, 201);
  const unitResponse = (await createUnit.json()) as { id: number };
  assert.equal(
    db.prepare('SELECT name FROM physics_units WHERE id = ?').get(unitResponse.id)?.name,
    'Waves and Oscillations'
  );
  const refreshedAcademics = await fetch(`${baseUrl}/api/v1/academics/overview`, {
    headers: { Authorization: `Bearer ${response.token}` },
  });
  assert.equal(refreshedAcademics.status, 200);
  const refreshedAcademicsBody = (await refreshedAcademics.json()) as {
    units: Array<{ id: number; academicYearId: number; name: string; unitNumber: number }>;
  };
  assert.deepEqual(
    refreshedAcademicsBody.units.find((unit) => unit.id === unitResponse.id),
    {
      id: unitResponse.id,
      academicYearId: yearResponse.id,
      unitNumber: 1,
      name: 'Waves and Oscillations',
      description: 'Unit description',
      syllabus: 'Unit syllabus',
      learningMaterials: [],
      isHidden: false,
      questionCount: 0,
      videoCount: 0,
    }
  );

  const autoCreateUnit = await fetch(`${baseUrl}/api/v1/admin/units`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${response.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ academicYearId: yearResponse.id, name: 'Automatically Numbered Unit' }),
  });
  assert.equal(autoCreateUnit.status, 201);
  const autoUnitResponse = (await autoCreateUnit.json()) as { id: number; unitNumber: number };
  assert.equal(autoUnitResponse.unitNumber, 2);
  assert.equal(
    db.prepare('SELECT unit_number FROM physics_units WHERE id = ?').get(autoUnitResponse.id)?.unit_number,
    2
  );

  for (const unitNumber of [3, 4, 5]) {
    const fillUnit = await fetch(`${baseUrl}/api/v1/admin/units`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${response.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ academicYearId: yearResponse.id, unitNumber, name: `Unit ${unitNumber}` }),
    });
    assert.equal(fillUnit.status, 201);
  }
  const sixthUnit = await fetch(`${baseUrl}/api/v1/admin/units`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${response.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ academicYearId: yearResponse.id, name: 'Unit Six' }),
  });
  assert.equal(sixthUnit.status, 201);
  const sixthUnitResponse = (await sixthUnit.json()) as { id: number; unitNumber: number };
  assert.equal(sixthUnitResponse.unitNumber, 6);
  assert.equal(
    db.prepare('SELECT unit_number FROM physics_units WHERE id = ?').get(sixthUnitResponse.id)?.unit_number,
    6
  );
  const refreshedAfterSixthUnit = await fetch(`${baseUrl}/api/v1/academics/overview`, {
    headers: { Authorization: `Bearer ${response.token}` },
  });
  assert.equal(refreshedAfterSixthUnit.status, 200);
  const refreshedAfterSixthUnitBody = (await refreshedAfterSixthUnit.json()) as {
    units: Array<{ id: number; unitNumber: number; name: string }>;
  };
  const savedSixthUnits = refreshedAfterSixthUnitBody.units.filter(
    (unit) => unit.id === sixthUnitResponse.id
  );
  assert.equal(savedSixthUnits.length, 1);
  assert.equal(savedSixthUnits[0].unitNumber, 6);
  assert.equal(savedSixthUnits[0].name, 'Unit Six');

  const duplicateUnit = await fetch(`${baseUrl}/api/admin/units`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${response.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ academicYearId: yearResponse.id, unitNumber: 1, name: 'Duplicate Unit' }),
  });
  assert.equal(duplicateUnit.status, 409);

  const invalidUnitNumber = await fetch(`${baseUrl}/api/admin/units`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${response.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ academicYearId: yearResponse.id,     unitNumber: 0, name: 'Invalid Unit' }),
  });
  assert.equal(invalidUnitNumber.status, 400);

  const setUnitHidden = await fetch(`${baseUrl}/api/v1/admin/units/${unitResponse.id}/visibility`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${response.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ isHidden: true }),
  });
  assert.equal(setUnitHidden.status, 200);
  assert.equal(
    db.prepare('SELECT is_hidden FROM physics_units WHERE id = ?').get(unitResponse.id)?.is_hidden,
    1
  );
  const hiddenOverview = await fetch(`${baseUrl}/api/academics/overview`, {
    headers: { Authorization: `Bearer ${response.token}` },
  });
  assert.equal(hiddenOverview.status, 200);
  const hiddenOverviewBody = (await hiddenOverview.json()) as {
    units: Array<{ id: number; isHidden: boolean }>;
  };
  assert.equal(hiddenOverviewBody.units.find((unit) => unit.id === unitResponse.id)?.isHidden, true);
  const facultyUserId = Number(
    db
      .prepare(
        `INSERT INTO users (user_code, name, email, role, password_hash, must_change_password)
         VALUES ('FAC-UNIT-VIEW', 'Faculty Unit Viewer', 'faculty@example.test', 'faculty', 'test-hash', 0)`
      )
      .run().lastInsertRowid
  );
  const facultyToken = signAuthToken({
    id: facultyUserId,
    role: 'faculty',
    userCode: 'FAC-UNIT-VIEW',
  });
  const facultyOverview = await fetch(`${baseUrl}/api/academics/overview`, {
    headers: { Authorization: `Bearer ${facultyToken}` },
  });
  assert.equal(facultyOverview.status, 200);
  const facultyOverviewBody = (await facultyOverview.json()) as {
    units: Array<{ id: number }>;
  };
  assert.equal(facultyOverviewBody.units.some((unit) => unit.id === unitResponse.id), false);

  const setUnitVisible = await fetch(`${baseUrl}/api/v1/admin/units/${unitResponse.id}/visibility`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${response.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ isHidden: false }),
  });
  assert.equal(setUnitVisible.status, 200);
  const visibleOverview = await fetch(`${baseUrl}/api/academics/overview`, {
    headers: { Authorization: `Bearer ${response.token}` },
  });
  assert.equal(visibleOverview.status, 200);
  const visibleOverviewBody = (await visibleOverview.json()) as {
    units: Array<{ id: number; isHidden: boolean }>;
  };
  assert.equal(visibleOverviewBody.units.find((unit) => unit.id === unitResponse.id)?.isHidden, false);
  const facultyVisibleOverview = await fetch(`${baseUrl}/api/academics/overview`, {
    headers: { Authorization: `Bearer ${facultyToken}` },
  });
  assert.equal(facultyVisibleOverview.status, 200);
  const facultyVisibleOverviewBody = (await facultyVisibleOverview.json()) as {
    units: Array<{ id: number }>;
  };
  assert.equal(facultyVisibleOverviewBody.units.some((unit) => unit.id === unitResponse.id), true);

  const createThirdYear = await fetch(`${baseUrl}/api/admin/years`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${response.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ code: 'UG3', name: 'Third Year' }),
  });
  assert.equal(createThirdYear.status, 201);
  const thirdYearResponse = (await createThirdYear.json()) as { id: number };
  const updateUnit = await fetch(`${baseUrl}/api/admin/units/${unitResponse.id}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${response.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: 'Updated Unit Name',
      academicYearId: thirdYearResponse.id,
      description: '',
      syllabus: '',
    }),
  });
  assert.equal(updateUnit.status, 200);
  const updatedUnitRow = db
    .prepare('SELECT name, academic_year_id FROM physics_units WHERE id = ?')
    .get(unitResponse.id) as { name: string; academic_year_id: number };
  assert.equal(updatedUnitRow.name, 'Updated Unit Name');
  assert.equal(updatedUnitRow.academic_year_id, thirdYearResponse.id);

  const deleteUnit = await fetch(`${baseUrl}/api/admin/units/${unitResponse.id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${response.token}` },
  });
  assert.equal(deleteUnit.status, 200);
  assert.equal(
    db.prepare('SELECT id FROM physics_units WHERE id = ?').get(unitResponse.id),
    undefined
  );

  const createVideo = await fetch(`${baseUrl}/api/admin/videos`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${response.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      academicYearId: 1,
      unitId: 10,
      title: 'Review lecture',
      description: 'Pending review',
      videoUrl: 'https://example.test/video',
    }),
  });
  assert.equal(createVideo.status, 200);
  const videoResponse = (await createVideo.json()) as { id: number };
  assert.equal(db.prepare('SELECT status FROM videos WHERE id = ?').get(videoResponse.id)?.status, 'draft');

  const publishVideo = await fetch(`${baseUrl}/api/admin/videos/${videoResponse.id}/status`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${response.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ status: 'published' }),
  });
  assert.equal(publishVideo.status, 200);
  assert.equal(db.prepare('SELECT status FROM videos WHERE id = ?').get(videoResponse.id)?.status, 'published');

  const unpublishVideo = await fetch(`${baseUrl}/api/admin/videos/${videoResponse.id}/status`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${response.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ status: 'draft' }),
  });
  assert.equal(unpublishVideo.status, 200);
  assert.equal(db.prepare('SELECT status FROM videos WHERE id = ?').get(videoResponse.id)?.status, 'draft');

  const removeVideo = await fetch(`${baseUrl}/api/admin/videos/${videoResponse.id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${response.token}` },
  });
  assert.equal(removeVideo.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM videos').get()?.count, 0);
});
