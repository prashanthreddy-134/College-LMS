import { prisma } from "./prisma";

async function main() {
  const triggers = await prisma.$queryRaw`
    SELECT
      event_object_table::text AS table_name,
      trigger_name::text AS trigger_name,
      event_manipulation::text AS event,
      action_timing::text AS timing,
      action_statement::text AS action
    FROM information_schema.triggers
    WHERE trigger_schema = 'public'
      AND event_object_table IN (
        'profiles', 'departments', 'courses',
        'enrollments', 'audit_logs'
      )
    ORDER BY event_object_table, trigger_name;
  `;

  const authForeignKeys = await prisma.$queryRaw`
    SELECT
      tc.table_name::text AS table_name,
      kcu.column_name::text AS column_name,
      ccu.table_schema::text AS referenced_schema,
      ccu.table_name::text AS referenced_table,
      ccu.column_name::text AS referenced_column
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name
      AND tc.constraint_schema = kcu.constraint_schema
    JOIN information_schema.constraint_column_usage ccu
      ON ccu.constraint_name = tc.constraint_name
      AND ccu.constraint_schema = tc.constraint_schema
    WHERE tc.constraint_type = 'FOREIGN KEY'
      AND tc.table_schema = 'public'
      AND ccu.table_schema = 'auth'
    ORDER BY tc.table_name;
  `;

  console.log("\n=== PUBLIC TABLE TRIGGERS ===");
  console.table(triggers);

  console.log("\n=== AUTH FOREIGN KEYS ===");
  console.table(authForeignKeys);
}

main()
  .catch((error) => {
    console.error("Auth inspection failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });