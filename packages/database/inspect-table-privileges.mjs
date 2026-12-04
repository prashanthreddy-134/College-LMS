import { Client } from "pg";

const client = new Client({
  connectionString: process.env.DATABASE_URL
});

try {
  await client.connect();

  const result = await client.query(`
    SELECT
      grantee,
      table_name,
      privilege_type,
      is_grantable
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name IN (
        'profiles',
        'departments',
        'courses',
        'enrollments',
        'audit_logs'
      )
    ORDER BY table_name, grantee, privilege_type;
  `);

  console.table(result.rows);
} catch (error) {
  console.error("Inspection failed:", error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
