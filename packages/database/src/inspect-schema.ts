import { prisma } from "./prisma";

async function main() {
  console.log("\n=== TABLES ===");

  const tables = await prisma.$queryRaw`
    SELECT table_name::text AS table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name IN (
        'profiles', 'departments', 'courses',
        'enrollments', 'audit_logs'
      )
    ORDER BY table_name;
  `;

  console.table(tables);

  console.log("\n=== COLUMNS ===");

  const columns = await prisma.$queryRaw`
    SELECT
      table_name::text AS table_name,
      column_name::text AS column_name,
      data_type::text AS data_type,
      udt_name::text AS udt_name,
      is_nullable::text AS is_nullable,
      column_default::text AS column_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN (
        'profiles', 'departments', 'courses',
        'enrollments', 'audit_logs'
      )
    ORDER BY table_name, ordinal_position;
  `;

  console.table(columns);

  console.log("\n=== FOREIGN KEYS ===");

  const foreignKeys = await prisma.$queryRaw`
    SELECT
      tc.table_name::text AS table_name,
      kcu.column_name::text AS column_name,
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
      AND tc.constraint_schema = 'public'
      AND tc.table_name IN (
        'profiles', 'departments', 'courses',
        'enrollments', 'audit_logs'
      )
    ORDER BY tc.table_name, kcu.column_name;
  `;

  console.table(foreignKeys);

  console.log("\n=== ROW LEVEL SECURITY ===");

  const rls = await prisma.$queryRaw`
    SELECT
      c.relname::text AS table_name,
      c.relrowsecurity AS rls_enabled,
      c.relforcerowsecurity AS rls_forced
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN (
        'profiles', 'departments', 'courses',
        'enrollments', 'audit_logs'
      )
    ORDER BY c.relname;
  `;

  console.table(rls);

  console.log("\n=== RLS POLICIES ===");

  const policies = await prisma.$queryRaw`
    SELECT
      tablename::text AS tablename,
      policyname::text AS policyname,
      permissive::text AS permissive,
      roles::text AS roles,
      cmd::text AS command,
      qual::text AS using_expression,
      with_check::text AS check_expression
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'profiles', 'departments', 'courses',
        'enrollments', 'audit_logs'
      )
    ORDER BY tablename, policyname;
  `;

  console.table(policies);
}

main()
  .catch((error) => {
    console.error("Schema inspection failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });