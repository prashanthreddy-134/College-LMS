import { Client } from "pg";

const client = new Client({
  connectionString: process.env.DATABASE_URL
});

try {
  await client.connect();

  console.log("\n--- FOREIGN KEY DEFINITIONS ---");

  const foreignKeys = await client.query(`
    SELECT
      conrelid::regclass AS table_name,
      conname AS constraint_name,
      confrelid::regclass AS referenced_table,
      pg_get_constraintdef(oid) AS definition,
      convalidated AS validated
    FROM pg_constraint
    WHERE contype = 'f'
      AND connamespace = 'public'::regnamespace
      AND conrelid::regclass::text IN (
        'public.profiles',
        'public.departments',
        'public.courses',
        'public.enrollments',
        'public.audit_logs'
      )
    ORDER BY table_name, constraint_name;
  `);

  console.table(foreignKeys.rows);

  console.log("\n--- COLUMN TYPES AND DEFAULTS ---");

  const columns = await client.query(`
    SELECT
      table_name,
      column_name,
      data_type,
      udt_name,
      is_nullable,
      column_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN (
        'profiles', 'departments', 'courses',
        'enrollments', 'audit_logs'
      )
    ORDER BY table_name, ordinal_position;
  `);

  console.table(columns.rows);

} catch (error) {
  console.error("Inspection failed:", error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
