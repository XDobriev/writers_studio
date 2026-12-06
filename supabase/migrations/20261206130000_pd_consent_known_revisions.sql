-- Редакция согласия ПДн из клиентских метаданных принимается только из серверного списка:
-- произвольное значение не попадёт в profiles как «подтверждение». Сам факт согласия сервер
-- доказать не может (signUp делает клиент), список лишь отсекает подделку редакции.
-- При смене текста /consent добавить новую редакцию сюда новой миграцией (CREATE OR REPLACE)
-- и обновить PD_CONSENT_REVISION в supabase/functions/_shared/pdConsent.ts.
--
-- ROLLBACK: вернуть handle_new_user_profile из 20261205233428_pd_consent_record.sql.

CREATE OR REPLACE FUNCTION public.handle_new_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_consent boolean := COALESCE(NEW.raw_user_meta_data ->> 'marketing_consent', '') = 'true';
  v_known_revisions constant text[] := ARRAY['2026-12-05'];
  v_pd_revision text := NEW.raw_user_meta_data ->> 'pd_consent_revision';
BEGIN
  IF v_pd_revision IS NULL OR NOT (v_pd_revision = ANY (v_known_revisions)) THEN
    v_pd_revision := NULL;
  END IF;
  INSERT INTO public.profiles (user_id, plan, marketing_consent, marketing_consent_at, pd_consent_revision, pd_consent_at)
  VALUES (NEW.id, 'free', v_consent, CASE WHEN v_consent THEN now() END,
          v_pd_revision, CASE WHEN v_pd_revision IS NOT NULL THEN now() END)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;
