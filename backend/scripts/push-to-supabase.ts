import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { closeDb, getDb } from '../server/db.ts';

dotenv.config({ path: path.resolve(process.cwd(), 'backend', '.env') });

/**
 * Applies supabase/migrations/0001_initial_schema.sql and (if present)
 * backend/data/supabase_data_migration.sql to the target Supabase PostgreSQL
 * database configured via DATABASE_URL, then verifies table row counts.
 *
 * Usage:
 *   npm run db:push-supabase
 */
async function main() {
  const schemaPath = path.resolve(process.cwd(), 'supabase', 'migrations', '0001_initial_schema.sql');
  const dataPath = path.resolve(process.cwd(), 'backend', 'data', 'supabase_data_migration.sql');

  if (!fs.existsSync(schemaPath)) {
    throw new Error(`Schema migration not found at ${schemaPath}`);
  }

  const db = getDb();
  try {
    console.log('1. Connecting to Supabase PostgreSQL...');
    await db.queryOne('SELECT 1 AS ok');

    console.log('2. Applying schema migration (supabase/migrations/0001_initial_schema.sql)...');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    await db.exec(schemaSql);
    console.log('   Schema applied.');

    if (fs.existsSync(dataPath)) {
      console.log('3. Applying exported SQLite data (backend/data/supabase_data_migration.sql)...');
      const dataSql = fs.readFileSync(dataPath, 'utf8');
      await db.exec(dataSql);
      console.log('   Data imported and identity sequences synchronized.');
    } else {
      console.log('3. No backend/data/supabase_data_migration.sql found; skipping data import.');
    }

    console.log('4. Verifying row counts in Supabase:');
    const counts = await db.query<{ table_name: string; row_count: number }>(`
      SELECT 'users' AS table_name, COUNT(*) AS row_count FROM public.users
      UNION ALL SELECT 'academic_years', COUNT(*) FROM public.academic_years
      UNION ALL SELECT 'physics_units', COUNT(*) FROM public.physics_units
      UNION ALL SELECT 'student_profiles', COUNT(*) FROM public.student_profiles
      UNION ALL SELECT 'questions', COUNT(*) FROM public.questions
      UNION ALL SELECT 'study_materials', COUNT(*) FROM public.study_materials
      UNION ALL SELECT 'question_import_drafts', COUNT(*) FROM public.question_import_drafts
      UNION ALL SELECT 'challenge_sessions', COUNT(*) FROM public.challenge_sessions
      UNION ALL SELECT 'student_answers', COUNT(*) FROM public.student_answers
      UNION ALL SELECT 'daily_challenges', COUNT(*) FROM public.daily_challenges
      UNION ALL SELECT 'points_transactions', COUNT(*) FROM public.points_transactions
      UNION ALL SELECT 'audit_logs', COUNT(*) FROM public.audit_logs
      ORDER BY table_name
    `);
    for (const row of counts) {
      console.log(`   ${row.table_name}: ${row.row_count}`);
    }
    console.log('Supabase migration complete.');
  } finally {
    await closeDb();
  }
}

main().catch((err) => {
  console.error('Supabase migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
