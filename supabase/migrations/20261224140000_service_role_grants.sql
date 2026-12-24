-- Edge Functions работают под service_role. Боевая база создана, когда Supabase выдавал
-- этой роли права на новые объекты public автоматически; в новых проектах этого нет,
-- и на базе, собранной из миграций, платежи, письма и вход через Telegram/VK получают
-- «permission denied». На проде эти права уже есть, для него миграция ничего не меняет.
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- Хук Auth: вызывает только supabase_auth_admin (20261204123751_guard_email_registration.sql).
REVOKE EXECUTE ON FUNCTION public.guard_email_registration(jsonb) FROM service_role;

-- То же для объектов из следующих миграций. anon и authenticated сюда не добавлять:
-- их права каждая миграция выдаёт явно.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
