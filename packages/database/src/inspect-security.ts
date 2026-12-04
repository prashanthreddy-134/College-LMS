import { prisma } from "./prisma";

async function main() {
  const role = await prisma.$queryRaw`
    SELECT
      current_user::text AS current_user,
      session_user::text AS session_user,
      r.rolsuper AS is_superuser,
      r.rolbypassrls AS bypasses_rls
    FROM pg_roles r
    WHERE r.rolname = current_user;
  `;

  const owners = await prisma.$queryRaw`
    SELECT
      c.relname::text AS table_name,
      pg_get_userbyid(c.relowner)::text AS table_owner,
      c.relrowsecurity AS rls_enabled,
      c.relforcerowsecurity AS force_rls
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN (
        'profiles', 'departments', 'courses',
        'enrollments', 'audit_logs'
      )
    ORDER BY c.relname;
  `;

  const functions = await prisma.$queryRaw`
    SELECT
      n.nspname::text AS schema_name,
      p.proname::text AS function_name,
      pg_get_function_arguments(p.oid)::text AS arguments,
      pg_get_functiondef(p.oid)::text AS definition,
      p.prosecdef AS security_definer
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private'
      AND p.proname IN (
        'is_admin',
        'teaches_course',
        'is_enrolled',
        'can_view_student_profile'
      )
    ORDER BY p.proname;
  `;

  console.log("\n=== DATABASE ROLE ===");
  console.table(role);

  console.log("\n=== TABLE OWNERS ===");
  console.table(owners);

  console.log("\n=== SECURITY FUNCTIONS ===");
  console.table(functions);
}

main()
  .catch((error) => {
    console.error("Security inspection failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });