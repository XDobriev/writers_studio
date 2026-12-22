-- Источник регистрации и путь каждого лида до оплаты.
--
-- 1. profiles.signup_source: откуда пришёл человек (UTM, домен сайта, страница входа, часовой пояс).
--    При регистрации по почте приходит в user_metadata и сохраняется триггером: письмо подтверждения
--    часто открывают в другом браузере. После входа через Telegram и VK его пишет record_signup_source().
--    Прямого UPDATE у пользователя нет; аккаунты, созданные раньше, остаются без источника.
-- 2. get_admin_leads(): по строке на регистрацию, с пройденными шагами. Только для админа.
--
-- Применить ДО выкладки фронта. Без миграции регистрация работает, но источник не сохраняется.
--
-- ROLLBACK:
--   вернуть handle_new_user_profile из 20261208200000_pd_consent_revision_speller.sql;
--   DROP FUNCTION public.get_admin_leads();
--   DROP FUNCTION public.record_signup_source(jsonb);
--   ALTER TABLE public.profiles DROP COLUMN signup_source;
--   DROP FUNCTION public.clean_signup_source(jsonb);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS signup_source jsonb;

-- Данные приходят из браузера: берём только известные ключи и обрезаем значения.
CREATE OR REPLACE FUNCTION public.clean_signup_source(p_source jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT jsonb_object_agg(k, left(p_source ->> k, 100))
  FROM unnest(ARRAY['source', 'medium', 'campaign', 'content', 'referrer', 'landing', 'tz']) AS k
  WHERE COALESCE(p_source ->> k, '') <> '';
$$;

REVOKE ALL ON FUNCTION public.clean_signup_source(jsonb) FROM PUBLIC, anon, authenticated;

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
  INSERT INTO public.profiles (user_id, plan, marketing_consent, marketing_consent_at, pd_consent_revision, pd_consent_at, signup_source)
  VALUES (NEW.id, 'free', v_consent, CASE WHEN v_consent THEN now() END,
          v_pd_revision, CASE WHEN v_pd_revision IS NOT NULL THEN now() END,
          public.clean_signup_source(NEW.raw_user_meta_data -> 'signup_source'))
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

-- Вызывается после каждого входа через соцсеть, поэтому пишет только новому аккаунту и один раз.
CREATE OR REPLACE FUNCTION public.record_signup_source(p_source jsonb)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.profiles
     SET signup_source = public.clean_signup_source(p_source)
   WHERE user_id = (SELECT auth.uid())
     AND signup_source IS NULL
     AND created_at > now() - interval '1 hour';
$$;

REVOKE ALL ON FUNCTION public.record_signup_source(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_signup_source(jsonb) TO authenticated;

-- Учебная книга не считается: она есть у каждого и не говорит о работе автора.
CREATE OR REPLACE FUNCTION public.get_admin_leads()
RETURNS json
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;

  RETURN (
    SELECT COALESCE(json_agg(lead ORDER BY lead.created_at DESC), '[]'::json)
    FROM (
      SELECT
        u.id,
        u.email,
        u.created_at,
        p.signup_source,
        u.email_confirmed_at IS NOT NULL AS confirmed,
        own.words > 0 AS has_text,
        own.words >= 500 AND own.characters >= 2 AS activated,
        EXISTS (
          SELECT 1
          FROM public.writing_snapshots s
          JOIN public.books b ON b.id = s.book_id
          WHERE s.user_id = u.id
            AND NOT b.is_sample
            AND s.written_words > 0
            AND s.date BETWEEN timezone('Europe/Moscow', u.created_at)::date + 1
                           AND timezone('Europe/Moscow', u.created_at)::date + 7
        ) AS returned,
        p.trial_started_at IS NOT NULL AS trial,
        EXISTS (SELECT 1 FROM public.payments pay WHERE pay.user_id = u.id) AS checkout,
        EXISTS (SELECT 1 FROM public.payments pay WHERE pay.user_id = u.id AND pay.confirmed_at IS NOT NULL) AS paid
      FROM public.profiles p
      JOIN auth.users u ON u.id = p.user_id
      CROSS JOIN LATERAL (
        SELECT
          COALESCE(sum(b.words), 0) AS words,
          COALESCE(sum((SELECT count(*) FROM public.characters c WHERE c.book_id = b.id)), 0) AS characters
        FROM public.books b
        WHERE b.user_id = u.id AND NOT b.is_sample
      ) own
      WHERE NOT COALESCE(p.is_test, false)
    ) lead
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_leads() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_leads() TO authenticated;
