-- Согласие на письма (152-ФЗ): сохранить галочку регистрации, слать письмо о возвращении
-- только согласившимся, дать отписку по ссылке и переключатель в настройках.
-- Существующие пользователи остаются без согласия: задним числом не подписываем.
--
-- ROLLBACK:
--   вернуть handle_new_user_profile из 20261022000000_baseline_drift.sql и
--   get_inactive_users_for_retention из 20261022000300_auth_hardening.sql (после DROP FUNCTION);
--   DROP FUNCTION public.set_marketing_consent(boolean), public.unsubscribe_marketing(uuid);
--   ALTER TABLE public.profiles DROP COLUMN marketing_consent, DROP COLUMN marketing_consent_at,
--     DROP COLUMN unsubscribe_token;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS marketing_consent boolean NOT NULL DEFAULT false,
  -- когда согласие в последний раз дано или отозвано
  ADD COLUMN IF NOT EXISTS marketing_consent_at timestamptz,
  ADD COLUMN IF NOT EXISTS unsubscribe_token uuid NOT NULL DEFAULT gen_random_uuid();

CREATE UNIQUE INDEX IF NOT EXISTS profiles_unsubscribe_token_idx ON public.profiles (unsubscribe_token);
-- UPDATE этих колонок роли authenticated не выдаётся: только через функции ниже.

CREATE OR REPLACE FUNCTION public.handle_new_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_consent boolean := COALESCE(NEW.raw_user_meta_data ->> 'marketing_consent', '') = 'true';
BEGIN
  INSERT INTO public.profiles (user_id, plan, marketing_consent, marketing_consent_at)
  VALUES (NEW.id, 'free', v_consent, CASE WHEN v_consent THEN now() END)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_marketing_consent(p_consent boolean)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  UPDATE public.profiles
     SET marketing_consent = p_consent, marketing_consent_at = now()
   WHERE user_id = auth.uid() AND marketing_consent IS DISTINCT FROM p_consent;
$$;

REVOKE ALL ON FUNCTION public.set_marketing_consent(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_marketing_consent(boolean) TO authenticated;

-- Отписка по ссылке из письма: без входа, право даёт знание токена. Только отзывает согласие.
CREATE OR REPLACE FUNCTION public.unsubscribe_marketing(p_token uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.profiles
     SET marketing_consent = false,
         marketing_consent_at = CASE WHEN marketing_consent THEN now() ELSE marketing_consent_at END
   WHERE unsubscribe_token = p_token;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.unsubscribe_marketing(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.unsubscribe_marketing(uuid) TO anon, authenticated;

-- Тип результата меняется, поэтому DROP + CREATE.
DROP FUNCTION IF EXISTS public.get_inactive_users_for_retention();

CREATE FUNCTION public.get_inactive_users_for_retention()
RETURNS TABLE(user_id uuid, email text, display_name text, book_title text, unsubscribe_token uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    p.user_id,
    u.email,
    COALESCE(
      u.raw_user_meta_data->>'full_name',
      u.raw_user_meta_data->>'name',
      split_part(u.email, '@', 1)
    ) AS display_name,
    (SELECT b.title FROM public.books b WHERE b.user_id = p.user_id ORDER BY b.updated_at DESC LIMIT 1) AS book_title,
    p.unsubscribe_token
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.user_id
  WHERE
    p.marketing_consent
    AND p.is_test = false
    AND u.email IS NOT NULL
    AND u.email !~* '\.local$'
    AND u.email_confirmed_at IS NOT NULL
    AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until < now())
    AND (u.last_sign_in_at IS NULL OR u.last_sign_in_at < now() - interval '7 days')
    AND (p.retention_email_sent_at IS NULL OR p.retention_email_sent_at < now() - interval '7 days')
    AND EXISTS (SELECT 1 FROM public.books b WHERE b.user_id = p.user_id);
$$;

REVOKE ALL ON FUNCTION public.get_inactive_users_for_retention() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_inactive_users_for_retention() TO service_role;
