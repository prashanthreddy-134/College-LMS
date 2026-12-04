import { Client } from "pg";

const client = new Client({
  connectionString: process.env.DATABASE_URL
});

try {
  await client.connect();

  console.log("\n--- CONSTRAINTS ---");

  const constraints = await client.query(`
    SELECT
      tc.table_name,
      tc.constraint_name,
      tc.constraint_type,
      kcu.column_name,
      ccu.table_name AS referenced_table,
      ccu.column_name AS referenced_column
    FROM information_schema.table_constraints tc
    LEFT JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name
      AND tc.constraint_schema = kcu.constraint_schema
    LEFT JOIN information_schema.constraint_column_usage ccu
      ON tc.constraint_name = ccu.constraint_name
      AND tc.constraint_schema = ccu.constraint_schema
    WHERE tc.table_schema = 'public'
      AND tc.table_name IN (
        'profiles', 'departments', 'courses',
        'enrollments', 'audit_logs'
      )
    ORDER BY tc.table_name, tc.constraint_type;
  `);

  console.table(constraints.rows);

  console.log("\n--- INDEXES ---");

  const indexes = await client.query(`
    SELECT
      tablename,
      indexname,
      indexdef
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename IN (
        'profiles', 'departments', 'courses',
        'enrollments', 'audit_logs'
      )
    ORDER BY tablename, indexname;
  `);

  console.table(indexes.rows);

} catch (error) {
  console.error("Inspection failed:", error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
