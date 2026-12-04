import { Client } from "pg";

const client = new Client({
  connectionString: process.env.DATABASE_URL
});

try {
  await client.connect();

  const queries = [
    {
      name: "AUTH MIGRATION VERSIONS",
      sql: `SELECT version FROM auth.schema_migrations ORDER BY version DESC LIMIT 20`
    },
    {
      name: "REALTIME MIGRATION VERSIONS",
      sql: `SELECT version, inserted_at FROM realtime.schema_migrations ORDER BY inserted_at DESC LIMIT 20`
    },
    {
      name: "STORAGE MIGRATION VERSIONS",
      sql: `SELECT id, name, hash, executed_at FROM storage.migrations ORDER BY executed_at DESC LIMIT 20`
    }
  ];

  for (const query of queries) {
    console.log(`\n--- ${query.name} ---`);
    const result = await client.query(query.sql);
    console.table(result.rows);
  }
} catch (error) {
  console.error("Inspection failed:", error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
