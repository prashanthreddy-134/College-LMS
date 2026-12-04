import { Client } from "pg";

const client = new Client({
  connectionString: process.env.DATABASE_URL
});

try {
  await client.connect();

  const result = await client.query(`
    SELECT
      child.relname AS table_name,
      c.conname AS constraint_name,
      parent_ns.nspname AS referenced_schema,
      parent.relname AS referenced_table,
      pg_get_constraintdef(c.oid) AS definition,
      CASE c.confdeltype
        WHEN 'a' THEN 'NO ACTION'
        WHEN 'r' THEN 'RESTRICT'
        WHEN 'c' THEN 'CASCADE'
        WHEN 'n' THEN 'SET NULL'
        WHEN 'd' THEN 'SET DEFAULT'
      END AS on_delete,
      c.convalidated AS validated
    FROM pg_constraint c
    JOIN pg_class child ON child.oid = c.conrelid
    JOIN pg_namespace child_ns ON child_ns.oid = child.relnamespace
    LEFT JOIN pg_class parent ON parent.oid = c.confrelid
    LEFT JOIN pg_namespace parent_ns ON parent_ns.oid = parent.relnamespace
    WHERE c.contype = 'f'
      AND child_ns.nspname = 'public'
      AND child.relname IN (
        'profiles', 'departments', 'courses',
        'enrollments', 'audit_logs'
      )
    ORDER BY child.relname, c.conname;
  `);

  console.log("\n--- VERIFIED FOREIGN KEYS ---");
  console.table(result.rows);

  console.log("Foreign keys found:", result.rowCount);

} catch (error) {
  console.error("Inspection failed:", error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
