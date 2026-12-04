-- L-5: Auth вызывает эту функцию перед созданием аккаунта.
-- Подключение и откат описаны в docs/features/auth.md.
CREATE FUNCTION public.guard_email_registration(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  app_metadata jsonb := event #> '{user,app_metadata}';
  email text := lower(event #>> '{user,email}');
BEGIN
  -- Telegram/VK проверяют флаг перед admin.createUser и сами задают app_metadata.
  IF email = 'tg-' || (app_metadata ->> 'telegram_id') || '@telegram.local'
     OR email = 'vk-' || (app_metadata ->> 'vk_id') || '@vk.local' THEN
    RETURN '{}'::jsonb;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.feature_flags WHERE key = 'registration_open' AND enabled = false
  ) THEN
    RETURN '{"error":{"http_code":403,"message":"Регистрация временно закрыта"}}'::jsonb;
  END IF;

  RETURN '{}'::jsonb;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_email_registration(jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.guard_email_registration(jsonb) TO supabase_auth_admin;
GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
GRANT SELECT (key, enabled) ON public.feature_flags TO supabase_auth_admin;
