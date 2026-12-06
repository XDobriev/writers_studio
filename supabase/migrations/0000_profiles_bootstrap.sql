-- Объекты, созданные в проде вне миграций, нужные старым миграциям раньше
-- 20261022000000_baseline_drift (T-20). Проверка цепочки с нуля: npm run db:replay.
--
-- В проде profiles создана в мае 2026 миграцией, которой нет в репозитории
-- (в истории прода — 0011_profiles_plan), а 0011_audit_fixes_rls_indexes и следующие
-- уже обращаются к ней. Полное определение (остальные колонки, триггер создания
-- профиля, политики) добавляет 20261022000000_baseline_drift.sql через IF NOT EXISTS,
-- поэтому здесь только минимальный исходный вид.
--
-- Идемпотентна; на проде — no-op. История миграций прода ведётся по меткам времени
-- apply_migration и с именами файлов не сверяется.

CREATE TABLE IF NOT EXISTS public.profiles (
  user_id    uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  plan       text NOT NULL DEFAULT 'free'
             CONSTRAINT profiles_plan_check CHECK (plan = ANY (ARRAY['free'::text, 'pro'::text, 'lifetime'::text])),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'Users can view own profile') THEN
    CREATE POLICY "Users can view own profile" ON public.profiles
      FOR SELECT USING (auth.uid() = user_id);
  END IF;
  -- Её удаляет 0011_audit_fixes_rls_indexes (DROP POLICY без IF EXISTS).
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'Users can update own profile') THEN
    CREATE POLICY "Users can update own profile" ON public.profiles
      FOR UPDATE USING (auth.uid() = user_id);
  END IF;
END $$;

-- RPC, созданные в проде вне миграций, к которым старые миграции обращаются раньше
-- baseline_drift. Тела ссылаются на таблицы из 0001+, поэтому проверку тел отключаем
-- только на время этого файла; baseline_drift пересоздаёт их тем же определением.
SET check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.get_inactive_users_for_retention()
 RETURNS TABLE(user_id uuid, email text, display_name text, book_title text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p.user_id, u.email,
    COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', split_part(u.email, '@', 1)),
    (SELECT b.title FROM public.books b WHERE b.user_id = p.user_id ORDER BY b.updated_at DESC LIMIT 1)
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.user_id
  WHERE p.is_test = false AND u.email IS NOT NULL
    AND (u.last_sign_in_at IS NULL OR u.last_sign_in_at < now() - interval '7 days')
    AND (p.retention_email_sent_at IS NULL OR p.retention_email_sent_at < now() - interval '7 days')
    AND EXISTS (SELECT 1 FROM public.books b WHERE b.user_id = p.user_id);
$function$;

-- 202607030_advisor_hardening меняет search_path этих функций.
CREATE OR REPLACE FUNCTION public.handle_new_user_profile()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into public.profiles (user_id, plan)
  values (new.id, 'free')
  on conflict (user_id) do nothing;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.strip_html(html text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
BEGIN
  RETURN regexp_replace(
    regexp_replace(
      regexp_replace(html, '<style[\s\S]*?<\/style>', ' ', 'g'),
      '<script[\s\S]*?<\/script>', ' ', 'g'
    ),
    '<[^>]+>', ' ', 'g'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.compute_synopsis(html text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  plain TEXT;
BEGIN
  IF html IS NULL OR html = '' THEN RETURN ''; END IF;
  plain := trim(regexp_replace(strip_html(html), '\s+', ' ', 'g'));
  IF length(plain) <= 240 THEN RETURN plain; END IF;
  RETURN left(plain, 240) || '…';
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_chapters_synopsis_fn()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.synopsis IS NULL OR NEW.synopsis = '' THEN
      NEW.synopsis := compute_synopsis(NEW.content);
    END IF;
  ELSE
    IF NEW.synopsis IS NULL OR NEW.synopsis = '' OR NEW.synopsis = compute_synopsis(OLD.content) THEN
      NEW.synopsis := compute_synopsis(NEW.content);
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

RESET check_function_bodies;
