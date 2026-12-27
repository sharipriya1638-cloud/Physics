import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Exports all rows from the local SQLite database (backend/data/physics_arena.db)
 * into an idempotent, FK-ordered Supabase PostgreSQL data migration SQL file.
 *
 * Usage:
 *   npx tsx backend/scripts/export-sqlite-to-supabase.ts [sqlitePath] [outputSqlPath]
 *
 * Defaults:
 *   sqlitePath    -> backend/data/physics_arena.db
 *   outputSqlPath -> backend/data/supabase_data_migration.sql (gitignored because it contains user records)
 */

interface TableSpec {
  name: string;
  columns: string[];
  conflictTarget: string;
  identityColumn?: string;
  timestampColumns?: string[];
  dateColumns?: string[];
}

const TABLES: TableSpec[] = [
  {
    name: 'users',
    columns: [
      'id', 'user_code', 'name', 'email', 'role', 'password_hash',
      'password_changed_at', 'must_change_password', 'is_active', 'created_at', 'last_login_at',
    ],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['password_changed_at', 'created_at', 'last_login_at'],
  },
  {
    name: 'academic_years',
    columns: ['id', 'code', 'name', 'description', 'sort_order'],
    conflictTarget: '(id)',
    identityColumn: 'id',
  },
  {
    name: 'physics_units',
    columns: [
      'id', 'academic_year_id', 'unit_number', 'name', 'description',
      'syllabus', 'learning_materials_json', 'is_hidden',
    ],
    conflictTarget: '(id)',
    identityColumn: 'id',
  },
  {
    name: 'student_profiles',
    columns: [
      'user_id', 'register_number', 'department', 'academic_year_id', 'dob_hash',
      'total_points', 'current_streak', 'longest_streak', 'last_active_date',
      'total_challenges', 'total_correct', 'total_answered',
    ],
    conflictTarget: '(user_id)',
    dateColumns: ['last_active_date'],
  },
  {
    name: 'faculty_profiles',
    columns: [
      'user_id', 'department', 'designation', 'assigned_year_ids_json', 'assigned_unit_ids_json',
    ],
    conflictTarget: '(user_id)',
  },
  {
    name: 'questions',
    columns: [
      'id', 'academic_year_id', 'unit_id', 'category', 'difficulty', 'subtype',
      'prompt', 'formula_latex', 'given_values_json', 'required_quantity',
      'correct_answer', 'numerical_tolerance', 'expected_unit', 'options_json',
      'pairs_json', 'explanation', 'step_by_step_json', 'image_url', 'status',
      'created_by', 'approved_by', 'created_at',
    ],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['created_at'],
  },
  {
    name: 'study_materials',
    columns: [
      'id', 'academic_year_id', 'unit_id', 'semester', 'topic', 'title',
      'summary', 'content', 'source_filename', 'file_type', 'status',
      'uploaded_by', 'reviewed_by', 'created_at', 'updated_at', 'reviewed_at',
    ],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['created_at', 'updated_at', 'reviewed_at'],
  },
  {
    name: 'question_import_drafts',
    columns: [
      'id', 'academic_year_id', 'unit_id', 'semester', 'topic', 'category',
      'difficulty', 'prompt', 'options_json', 'correct_answer', 'explanation',
      'source_filename', 'status', 'published_question_id', 'uploaded_by',
      'reviewed_by', 'created_at', 'updated_at', 'reviewed_at',
    ],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['created_at', 'updated_at', 'reviewed_at'],
  },
  {
    name: 'document_imports',
    columns: [
      'id', 'filename', 'file_type', 'academic_year_id', 'unit_id', 'category',
      'difficulty', 'uploaded_by', 'extracted_count', 'status', 'raw_preview_json', 'created_at',
    ],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['created_at'],
  },
  {
    name: 'challenge_sessions',
    columns: [
      'id', 'user_id', 'academic_year_id', 'unit_id', 'category', 'difficulty',
      'question_count', 'timer_seconds', 'is_daily', 'daily_type',
      'question_ids_json', 'started_at', 'submitted_at', 'status',
      'correct_count', 'wrong_count', 'unanswered_count', 'academic_marks',
      'max_academic_marks', 'points_awarded', 'accuracy_pct', 'time_taken_seconds',
      'client_submission_id', 'source_platform',
    ],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['started_at', 'submitted_at'],
  },
  {
    name: 'student_answers',
    columns: [
      'id', 'session_id', 'question_id', 'selected_answer', 'is_correct',
      'answer_status', 'time_spent_seconds', 'points_earned',
    ],
    conflictTarget: '(id)',
    identityColumn: 'id',
  },
  {
    name: 'daily_challenges',
    columns: [
      'id', 'kolkata_date', 'daily_type', 'title', 'question_ids_json',
      'reward_bonus', 'published_by', 'is_active',
    ],
    conflictTarget: '(id)',
    identityColumn: 'id',
    dateColumns: ['kolkata_date'],
  },
  {
    name: 'points_transactions',
    columns: [
      'id', 'user_id', 'session_id', 'daily_challenge_id', 'points',
      'reason', 'kolkata_date', 'created_at',
    ],
    conflictTarget: '(id)',
    identityColumn: 'id',
    dateColumns: ['kolkata_date'],
    timestampColumns: ['created_at'],
  },
  {
    name: 'achievements',
    columns: ['id', 'code', 'title', 'description', 'threshold_type', 'threshold_value', 'icon_name'],
    conflictTarget: '(id)',
    identityColumn: 'id',
  },
  {
    name: 'student_achievements',
    columns: ['id', 'user_id', 'achievement_id', 'unlocked_at'],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['unlocked_at'],
  },
  {
    name: 'videos',
    columns: [
      'id', 'academic_year_id', 'unit_id', 'title', 'description', 'duration_label',
      'video_url', 'topic_tag', 'created_by', 'created_at', 'status',
    ],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['created_at'],
  },
  {
    name: 'announcements',
    columns: ['id', 'title', 'body', 'target_year_id', 'priority', 'created_by', 'created_at'],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['created_at'],
  },
  {
    name: 'audit_logs',
    columns: ['id', 'user_id', 'action', 'entity_type', 'entity_id', 'details', 'ip_address', 'created_at'],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['created_at'],
  },
  {
    name: 'password_reset_requests',
    columns: ['id', 'user_id', 'reset_token_hash', 'expires_at', 'used_at', 'created_at'],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['expires_at', 'used_at', 'created_at'],
  },
  {
    name: 'simulation_progress',
    columns: ['id', 'user_id', 'sim_id', 'completed_at'],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['completed_at'],
  },
  {
    name: 'system_settings',
    columns: ['key', 'value_json', 'updated_at'],
    conflictTarget: '(key)',
    timestampColumns: ['updated_at'],
  },
  {
    name: 'content_migrations',
    columns: ['migration_id', 'applied_at'],
    conflictTarget: '(migration_id)',
    timestampColumns: ['applied_at'],
  },
  {
    name: 'ai_conversations',
    columns: ['id', 'created_by', 'title', 'created_at', 'updated_at'],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['created_at', 'updated_at'],
  },
  {
    name: 'ai_jobs',
    columns: [
      'id', 'job_type', 'status', 'requested_by', 'conversation_id', 'input_json',
      'result_json', 'error_code', 'error_message', 'model', 'input_tokens',
      'output_tokens', 'estimated_cost_usd', 'cancel_requested', 'created_at',
      'started_at', 'completed_at',
    ],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['created_at', 'started_at', 'completed_at'],
  },
  {
    name: 'ai_messages',
    columns: ['id', 'conversation_id', 'role', 'content', 'created_at'],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['created_at'],
  },
  {
    name: 'ai_documents',
    columns: [
      'id', 'job_id', 'original_filename', 'file_hash', 'file_type',
      'extracted_characters', 'uploaded_by', 'created_at',
    ],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['created_at'],
  },
  {
    name: 'ai_generated_questions',
    columns: [
      'id', 'job_id', 'document_id', 'source', 'academic_year_id', 'unit_id',
      'question_json', 'status', 'duplicate_of', 'created_by', 'published_question_id',
      'created_at', 'reviewed_at',
    ],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['created_at', 'reviewed_at'],
  },
  {
    name: 'ai_usage_logs',
    columns: ['id', 'job_id', 'model', 'input_tokens', 'output_tokens', 'estimated_cost_usd', 'created_at'],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['created_at'],
  },
  {
    name: 'ai_recommendations',
    columns: [
      'id', 'job_id', 'student_user_id', 'unit_id', 'recommendation_json',
      'status', 'baseline_accuracy', 'reviewed_by', 'created_at', 'reviewed_at',
    ],
    conflictTarget: '(id)',
    identityColumn: 'id',
    timestampColumns: ['created_at', 'reviewed_at'],
  },
];

function escapePgString(value: string): string {
  const normalized = value.replace(/\r\n/g, '\n');
  if (normalized.includes('\\')) {
    return `E'${normalized.replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;
  }
  return `'${normalized.replace(/'/g, "''")}'`;
}

function formatPgValue(
  value: unknown,
  column: string,
  spec: TableSpec
): string {
  if (value === null || value === undefined) {
    if (column === 'password_changed_at') return 'CURRENT_TIMESTAMP';
    return 'NULL';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'NULL';
    return String(value);
  }
  if (typeof value === 'bigint') {
    return String(value);
  }
  if (typeof value === 'boolean') {
    return value ? '1' : '0';
  }
  const str = String(value);
  if (spec.timestampColumns?.includes(column)) {
    if (!str.trim()) return column === 'password_changed_at' ? 'CURRENT_TIMESTAMP' : 'NULL';
    // SQLite datetime('now') produces 'YYYY-MM-DD HH:MM:SS' in UTC
    const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(str)
      ? `${str.replace(' ', 'T')}Z`
      : str;
    return `${escapePgString(iso)}::timestamptz`;
  }
  if (spec.dateColumns?.includes(column)) {
    if (!str.trim()) return 'NULL';
    return `${escapePgString(str.slice(0, 10))}::date`;
  }
  return escapePgString(str);
}

const sqlitePath = path.resolve(
  process.cwd(),
  process.argv[2] ?? path.join('backend', 'data', 'physics_arena.db')
);
const outputPath = path.resolve(
  process.cwd(),
  process.argv[3] ?? path.join('backend', 'data', 'supabase_data_migration.sql')
);

if (!fs.existsSync(sqlitePath)) {
  console.error(`SQLite database not found at: ${sqlitePath}`);
  process.exit(1);
}

const db = new DatabaseSync(sqlitePath, { readOnly: true });
const existingTables = new Set(
  (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map(
    (row) => row.name
  )
);

const lines: string[] = [
  '-- ============================================================================',
  '-- Physics Arena — SQLite to Supabase PostgreSQL Data Migration',
  `-- Generated: ${new Date().toISOString()}`,
  `-- Source:    ${path.basename(sqlitePath)}`,
  '-- ============================================================================',
  '-- Run AFTER supabase/migrations/0001_initial_schema.sql.',
  '-- Contains existing user records and password hashes: keep this file private',
  '-- and never commit it to public source control.',
  '-- ============================================================================',
  '',
  'BEGIN;',
  '',
];

const summary: Array<{ table: string; rows: number }> = [];

for (const spec of TABLES) {
  if (!existingTables.has(spec.name)) {
    summary.push({ table: spec.name, rows: 0 });
    continue;
  }

  const sqliteCols = new Set(
    (db.prepare(`PRAGMA table_info("${spec.name}")`).all() as Array<{ name: string }>).map((c) => c.name)
  );
  const cols = spec.columns.filter((col) => sqliteCols.has(col));
  if (cols.length === 0) continue;

  const rows = db
    .prepare(`SELECT ${cols.map((c) => `"${c}"`).join(', ')} FROM "${spec.name}"`)
    .all() as Array<Record<string, unknown>>;

  summary.push({ table: spec.name, rows: rows.length });

  if (rows.length === 0) continue;

  lines.push(`-- Table: public.${spec.name} (${rows.length} rows)`);
  const colList = cols.map((c) => `"${c}"`).join(', ');

  for (const row of rows) {
    const values = cols.map((col) => formatPgValue(row[col], col, spec)).join(', ');
    lines.push(
      `INSERT INTO public."${spec.name}" (${colList}) VALUES (${values}) ON CONFLICT ${spec.conflictTarget} DO NOTHING;`
    );
  }
  lines.push('');
}

lines.push('-- Synchronize PostgreSQL identity sequences with imported max IDs');
for (const spec of TABLES) {
  if (!spec.identityColumn) continue;
  lines.push(
    `SELECT setval(pg_get_serial_sequence('public.${spec.name}', '${spec.identityColumn}'), ` +
      `COALESCE((SELECT MAX("${spec.identityColumn}") FROM public."${spec.name}"), 1), ` +
      `EXISTS (SELECT 1 FROM public."${spec.name}"));`
  );
}

lines.push('', 'COMMIT;', '');

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, lines.join('\n'), 'utf8');
db.close();

console.log(`Exported SQLite data migration to: ${outputPath}`);
for (const item of summary) {
  if (item.rows > 0) {
    console.log(`  ${item.table}: ${item.rows} rows`);
  }
}
