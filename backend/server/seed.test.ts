import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { applyStudyContentMigrations } from './seed.ts';
import { SEED_QUESTIONS, SOUND_DOCX_QUESTIONS } from './seedData.ts';
import { createTestDb } from './testDb.ts';

test('Sound.docx content migration preserves other-year materials and creates ungraded drafts', async () => {
  const db = new DatabaseSync(':memory:');
  const appDb = createTestDb(db);
  db.exec(`
    CREATE TABLE content_migrations (
      migration_id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE academic_years (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, sort_order INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE users (id INTEGER PRIMARY KEY, user_code TEXT NOT NULL, role TEXT NOT NULL);
    CREATE TABLE physics_units (
      id INTEGER PRIMARY KEY,
      academic_year_id INTEGER NOT NULL,
      unit_number INTEGER NOT NULL,
      learning_materials_json TEXT NOT NULL DEFAULT '[]'
    );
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
      reviewed_at TEXT
    );
    CREATE TABLE question_import_drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      uploaded_by INTEGER,
      reviewed_by INTEGER,
      reviewed_at TEXT
    );
    CREATE TABLE questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL,
      unit_id INTEGER NOT NULL,
      category TEXT NOT NULL DEFAULT 'physics_quiz',
      difficulty TEXT NOT NULL DEFAULT 'easy',
      subtype TEXT,
      prompt TEXT NOT NULL,
      formula_latex TEXT,
      given_values_json TEXT NOT NULL DEFAULT '[]',
      required_quantity TEXT,
      correct_answer TEXT NOT NULL DEFAULT '',
      numerical_tolerance REAL NOT NULL DEFAULT 2.0,
      expected_unit TEXT,
      options_json TEXT NOT NULL DEFAULT '[]',
      pairs_json TEXT NOT NULL DEFAULT '[]',
      explanation TEXT NOT NULL DEFAULT '',
      step_by_step_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL,
      created_by INTEGER,
      approved_by INTEGER
    );
    CREATE TABLE student_answers (id INTEGER PRIMARY KEY, question_id INTEGER NOT NULL);
    CREATE TABLE audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      action TEXT,
      entity_type TEXT,
      entity_id TEXT,
      details TEXT,
      ip_address TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);
  db.prepare('INSERT INTO academic_years (id, code) VALUES (1, ?), (2, ?)').run('UG1', 'UG2');
  db.prepare('INSERT INTO users (id, user_code, role) VALUES (1, ?, ?), (2, ?, ?)').run(
    'ADMIN001',
    'admin',
    'FAC001',
    'faculty'
  );
  const insertUnit = db.prepare(
    'INSERT INTO physics_units (id, academic_year_id, unit_number, learning_materials_json) VALUES (?, ?, ?, ?)'
  );
  for (let unitNumber = 1; unitNumber <= 5; unitNumber += 1) {
    insertUnit.run(unitNumber, 1, unitNumber, unitNumber === 2
      ? JSON.stringify([
          { title: 'Sound and Rainbow Review Questions', type: 'notes', content: 'old default' },
          { title: 'Existing formula sheet', type: 'formula_sheet', content: 'F = ma' },
          { title: 'Teacher note', type: 'notes', content: 'keep this administrator content' },
        ])
      : '[]');
  }
  insertUnit.run(6, 2, 1, JSON.stringify([{ title: 'UG2 notes', type: 'notes', content: 'keep' }]));

  const seedQuestion = SEED_QUESTIONS.find((question) => question.yearCode === 'UG1')!;
  const seedUnitId = seedQuestion.unitNumber;
  db.prepare(
    `INSERT INTO questions (id, academic_year_id, unit_id, created_by, prompt, status)
     VALUES (1, 1, ?, 2, ?, 'published'), (2, 1, 1, 1, 'Real admin question', 'published')`
  ).run(seedUnitId, seedQuestion.prompt);
  db.prepare('INSERT INTO student_answers (id, question_id) VALUES (1, 1)').run();

  try {
    await applyStudyContentMigrations(appDb);
    await applyStudyContentMigrations(appDb);

    const ug1Materials = JSON.parse(
      String(db.prepare('SELECT learning_materials_json FROM physics_units WHERE id = 2').get()?.learning_materials_json)
    ) as Array<{ title: string; type: string; content: string }>;
    assert.deepEqual(ug1Materials.map((material) => material.title), [
      'Existing formula sheet',
      'Teacher note',
    ]);
    const ug2Materials = JSON.parse(
      String(db.prepare('SELECT learning_materials_json FROM physics_units WHERE id = 6').get()?.learning_materials_json)
    ) as Array<{ title: string }>;
    assert.equal(ug2Materials[0]?.title, 'UG2 notes');

    const materialRows = db
      .prepare('SELECT topic, unit_id, semester, status, content FROM study_materials ORDER BY id')
      .all() as Array<{ topic: string; unit_id: number | null; semester: string | null; status: string; content: string }>;
    assert.equal(materialRows.length, 2);
    assert.deepEqual(materialRows.map((row) => row.topic), ['Rainbow and Dispersion of Light', 'Sound']);
    assert.ok(materialRows.every((row) => row.unit_id === null && row.semester === null && row.status === 'published'));
    assert.ok(materialRows[0].content.includes(SOUND_DOCX_QUESTIONS[0].prompt));

    const importedRows = db
      .prepare(
        `SELECT topic, category, difficulty, prompt, options_json, correct_answer, explanation, unit_id, semester, status
         FROM question_import_drafts ORDER BY id`
      )
      .all() as Array<Record<string, unknown>>;
    assert.equal(importedRows.length, 6);
    for (const [index, row] of importedRows.entries()) {
      const source = SOUND_DOCX_QUESTIONS[index];
      assert.equal(row.topic, source.topic);
      assert.equal(row.category, source.category);
      assert.equal(row.prompt, source.prompt);
      assert.deepEqual(JSON.parse(String(row.options_json)), source.options);
      assert.equal(row.correct_answer, null);
      assert.equal(row.explanation, null);
      assert.equal(row.difficulty, null);
      assert.equal(row.unit_id, null);
      assert.equal(row.semester, null);
      assert.equal(row.status, 'draft');
    }

    assert.equal(db.prepare('SELECT status FROM questions WHERE id = 1').get()?.status, 'draft');
    assert.equal(db.prepare('SELECT status FROM questions WHERE id = 2').get()?.status, 'published');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM student_answers').get()?.count, 1);
  } finally {
    db.close();
  }
});
