-- Согласие на обработку ПДн (152-ФЗ): хранить дату и редакцию, чтобы согласие можно было подтвердить.
-- Дату ставит сервер. Аккаунты, созданные раньше, остаются без отметки: задним числом не пишем.
-- UPDATE новых колонок роли authenticated не выдаётся.
--
-- ROLLBACK:
--   вернуть handle_new_user_profile из 20261204093556_marketing_consent.sql;
--   ALTER TABLE public.profiles DROP COLUMN pd_consent_at, DROP COLUMN pd_consent_revision;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS pd_consent_at timestamptz,
  ADD COLUMN IF NOT EXISTS pd_consent_revision text;

CREATE OR REPLACE FUNCTION public.handle_new_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_consent boolean := COALESCE(NEW.raw_user_meta_data ->> 'marketing_consent', '') = 'true';
  v_pd_revision text := substring(NEW.raw_user_meta_data ->> 'pd_consent_revision' FROM '^\d{4}-\d{2}-\d{2}$');
BEGIN
  INSERT INTO public.profiles (user_id, plan, marketing_consent, marketing_consent_at, pd_consent_revision, pd_consent_at)
  VALUES (NEW.id, 'free', v_consent, CASE WHEN v_consent THEN now() END,
          v_pd_revision, CASE WHEN v_pd_revision IS NOT NULL THEN now() END)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;
