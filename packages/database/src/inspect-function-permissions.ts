import { prisma } from "./prisma";

async function main() {
  const functionPermissions = await prisma.$queryRaw`
    SELECT
      p.proname::text AS function_name,
      pg_get_userbyid(p.proowner)::text AS function_owner,
      p.prosecdef AS security_definer,
      p.proconfig::text AS function_settings,
      COALESCE(
        (
          SELECT json_agg(
            json_build_object(
              'grantee', CASE
                WHEN a.grantee = 0 THEN 'PUBLIC'
                ELSE pg_get_userbyid(a.grantee)
              END,
              'privilege', a.privilege_type,
              'grantable', a.is_grantable
            )
          )
          FROM aclexplode(
            COALESCE(p.proacl, acldefault('f', p.proowner))
          ) a
        ),
        '[]'::json
      )::text AS permissions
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

  const tablePermissions = await prisma.$queryRaw`
    SELECT
      table_name::text AS table_name,
      grantee::text AS grantee,
      privilege_type::text AS privilege
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name IN (
        'profiles', 'departments', 'courses',
        'enrollments', 'audit_logs'
      )
    ORDER BY table_name, grantee, privilege_type;
  `;

  console.log("\n=== FUNCTION PERMISSIONS ===");
  console.table(functionPermissions);

  console.log("\n=== TABLE PERMISSIONS ===");
  console.table(tablePermissions);
}

main()
  .catch((error) => {
    console.error("Permission inspection failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });