import { Client } from "pg";

const client = new Client({
  connectionString: process.env.DATABASE_URL
});

try {
  await client.connect();

  const result = await client.query(`
    SELECT
      table_name,
      table_type
    FROM information_schema.tables
    WHERE table_schema = 'public'
    ORDER BY table_name;
  `);

  console.log("\n--- COMPLETE PUBLIC TABLE INVENTORY ---");
  console.table(result.rows);

  console.log("Public objects found:", result.rowCount);

} catch (error) {
  console.error("Inspection failed:", error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
