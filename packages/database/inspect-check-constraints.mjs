import { Client } from "pg";

const client = new Client({
  connectionString: process.env.DATABASE_URL
});

try {
  await client.connect();

  const result = await client.query(`
    SELECT
      t.relname AS table_name,
      c.conname AS constraint_name,
      pg_get_constraintdef(c.oid) AS definition,
      c.convalidated AS validated
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.contype = 'c'
      AND n.nspname = 'public'
      AND t.relname IN (
        'profiles', 'departments', 'courses',
        'enrollments', 'audit_logs'
      )
    ORDER BY t.relname, c.conname;
  `);

  console.log("\n--- CHECK CONSTRAINT DEFINITIONS ---");
  console.table(result.rows);

} catch (error) {
  console.error("Inspection failed:", error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
