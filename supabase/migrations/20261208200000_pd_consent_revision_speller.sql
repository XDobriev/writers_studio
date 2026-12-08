-- Новая редакция согласия ПДн (2026-12-08): в получателях назван Яндекс.Спеллер (L-19).
-- Меняется только список известных редакций в handle_new_user_profile; прежняя редакция остаётся,
-- потому что вкладки со старой сборкой и ещё не задеплоенные telegram-auth / vk-auth шлют её.
-- Применить ДО выкладки фронта: иначе новая редакция сохранится как «согласия нет».
--
-- ROLLBACK: вернуть handle_new_user_profile из 20261206130000_pd_consent_known_revisions.sql.

CREATE OR REPLACE FUNCTION public.handle_new_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_consent boolean := COALESCE(NEW.raw_user_meta_data ->> 'marketing_consent', '') = 'true';
  v_known_revisions constant text[] := ARRAY['2026-12-05', '2026-12-08'];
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
