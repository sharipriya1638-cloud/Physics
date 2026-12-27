import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { buildPerformanceSnapshot, validateAiQuestion } from './aiService.ts';
import { createTestDb } from './testDb.ts';

function question(overrides: Record<string, unknown> = {}) {
  return {
    prompt: 'Which quantity is measured in newtons?',
    difficulty: 'medium',
    formulaLatex: null,
    givenValues: [],
    requiredQuantity: null,
    correctAnswer: 'Force',
    numericalTolerance: 2,
    expectedUnit: null,
    options: ['Force', 'Energy', 'Power', 'Charge'],
    pairs: [],
    explanation: 'A newton is the SI unit of force.',
    stepByStep: ['Identify the SI unit.'],
    ...overrides,
  };
}

test('AI multiple-choice validation rejects answers missing from the options', () => {
  assert.throws(
    () => validateAiQuestion(question({ correctAnswer: 'Momentum' }), 'physics_quiz', 'medium'),
    /correct answer is not present/
  );
});

test('AI numerical questions require numeric answers and given values', () => {
  assert.throws(
    () =>
      validateAiQuestion(
        question({ correctAnswer: 'about five', givenValues: [{ symbol: 'm', label: 'Mass', value: '2', unit: 'kg' }] }),
        'numerical_challenge',
        'medium'
      ),
    /non-numeric answer/
  );
  assert.throws(
    () => validateAiQuestion(question({ correctAnswer: '5' }), 'numerical_challenge', 'medium'),
    /missing its given values/
  );
});

test('AI formula matching answers are stored as left-to-right mappings', () => {
  const result = validateAiQuestion(
    question({
      correctAnswer: 'ignored',
      options: [],
      pairs: [
        { left: 'Newton second law', right: 'F = ma' },
        { left: 'Kinetic energy', right: 'K = 1/2 mv^2' },
      ],
    }),
    'match_formula',
    'medium'
  );
  assert.deepEqual(JSON.parse(result.correctAnswer), {
    'Newton second law': 'F = ma',
    'Kinetic energy': 'K = 1/2 mv^2',
  });
  assert.equal(result.pairs[0].id, 'pair-1');
});

test('performance snapshots aggregate completed PostgreSQL records only', async () => {
  const db = new DatabaseSync(':memory:');
  const appDb = createTestDb(db);
  db.exec(`
    CREATE TABLE physics_units (id INTEGER PRIMARY KEY, unit_number INTEGER, name TEXT);
    CREATE TABLE challenge_sessions (
      id INTEGER PRIMARY KEY, status TEXT, user_id INTEGER, academic_year_id INTEGER,
      unit_id INTEGER, category TEXT, submitted_at TEXT, question_count INTEGER,
      correct_count INTEGER, wrong_count INTEGER, unanswered_count INTEGER,
      academic_marks INTEGER, max_academic_marks INTEGER, points_awarded INTEGER,
      accuracy_pct REAL, time_taken_seconds INTEGER
    );
    CREATE TABLE student_answers (
      session_id INTEGER, question_id INTEGER, answer_status TEXT, is_correct INTEGER
    );
    CREATE TABLE questions (id INTEGER PRIMARY KEY, subtype TEXT);
    INSERT INTO physics_units VALUES (1, 1, 'Mechanics');
    INSERT INTO questions VALUES (1, 'Forces');
    INSERT INTO challenge_sessions VALUES
      (1, 'completed', 10, 1, 1, 'physics_quiz', '2026-03-01 10:00:00', 4, 3, 1, 0, 3, 4, 160, 75, 120),
      (2, 'in_progress', 10, 1, 1, 'physics_quiz', '2026-03-02 10:00:00', 4, 0, 0, 0, 0, 4, 0, 0, 10);
    INSERT INTO student_answers VALUES (1, 1, 'correct', 1);
  `);

  const snapshot = await buildPerformanceSnapshot(appDb, {});
  assert.equal(snapshot.recordCount, 1);
  assert.equal(snapshot.metrics.correctAnswers, 3);
  assert.equal(snapshot.metrics.averageAccuracyPct, 75);
  assert.deepEqual(snapshot.taggedTopicPerformance, [
    { topic: 'Forces', attempts: 1, accuracyPct: 100 },
  ]);
  await appDb.close();
});
