SELECT
    schemaname,
    tablename
FROM pg_tables
WHERE schemaname = 'supabase_migrations'
ORDER BY tablename;
