import { prisma } from "./prisma";

async function main() {
  const authTriggers = await prisma.$queryRaw`
    SELECT
      event_object_schema::text AS schema_name,
      event_object_table::text AS table_name,
      trigger_name::text AS trigger_name,
      event_manipulation::text AS event,
      action_timing::text AS timing,
      action_statement::text AS action
    FROM information_schema.triggers
    WHERE event_object_schema = 'auth'
      AND event_object_table = 'users'
    ORDER BY trigger_name;
  `;

  const profileConstraints = await prisma.$queryRaw`
    SELECT
      conname::text AS constraint_name,
      contype::text AS constraint_type,
      pg_get_constraintdef(oid)::text AS definition
    FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
    ORDER BY conname;
  `;

  console.log("\n=== SUPABASE AUTH USER TRIGGERS ===");
  console.table(authTriggers);

  console.log("\n=== PROFILE CONSTRAINTS ===");
  console.table(profileConstraints);
}

main()
  .catch((error) => {
    console.error("Inspection failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });