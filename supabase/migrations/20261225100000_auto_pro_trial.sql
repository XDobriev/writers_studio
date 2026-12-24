-- Проба Pro включается сама: 500 слов в своей книге или импорт рукописи.
--
-- 1. profiles.trial_source: кто включил пробу — 'auto' или 'manual'. NULL у проб до этой миграции (все ручные).
-- 2. start_auto_trial(): проверяет условие по базе и включает пробу один раз. Не подходит — NULL, без ошибки.
-- 3. start_pro_trial(): то же поведение, что раньше, плюс trial_source = 'manual'.
-- 4. get_admin_leads(): trial — ручная проба, trial_auto — автоматическая.
--
-- ROLLBACK:
--   DROP FUNCTION IF EXISTS public.start_auto_trial();
--   -- вернуть start_pro_trial из 20261129132806 и get_admin_leads из 20261222120000
--   DROP FUNCTION IF EXISTS public.grant_pro_trial(uuid, text);
--   ALTER TABLE public.profiles DROP COLUMN IF EXISTS trial_source;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS trial_source text CHECK (trial_source IN ('auto', 'manual'));

-- Внутренняя: условия проверяет вызывающая функция, строка профиля уже заблокирована ею.
CREATE OR REPLACE FUNCTION public.grant_pro_trial(p_user_id uuid, p_source text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now  timestamptz := now();
  v_ends timestamptz := v_now + interval '7 days';
BEGIN
  UPDATE public.profiles
     SET trial_started_at = v_now,
         trial_ends_at    = v_ends,
         trial_used       = true,
         trial_source     = p_source
   WHERE user_id = p_user_id;

  INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
  VALUES ('00000000-0000-0000-0000-000000000000', 'system', 'trial_started', p_user_id,
          jsonb_build_object('trial_started_at', v_now, 'trial_ends_at', v_ends, 'source', p_source));

  RETURN jsonb_build_object('trial_started_at', v_now, 'trial_ends_at', v_ends, 'trial_used', true);
END;
$$;

REVOKE ALL ON FUNCTION public.grant_pro_trial(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.start_pro_trial()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_prof   public.profiles%ROWTYPE;
  v_now    timestamptz := now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_prof.plan = 'lifetime'
     OR (v_prof.plan = 'pro' AND (v_prof.plan_expires_at IS NULL OR v_prof.plan_expires_at > v_now
         OR (NOT v_prof.cancel_at_period_end AND public.renewal_pending(v_prof))))
  THEN
    RAISE EXCEPTION 'already_paid' USING ERRCODE = 'P0001';
  END IF;

  IF v_prof.trial_used OR v_prof.trial_started_at IS NOT NULL THEN
    RAISE EXCEPTION 'trial_already_used' USING ERRCODE = 'P0001';
  END IF;

  RETURN public.grant_pro_trial(v_uid, 'manual');
END;
$$;

REVOKE ALL ON FUNCTION public.start_pro_trial() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_pro_trial() TO authenticated, service_role;

-- Условие клиент заметил сам, но верим только базе: слова книги пересчитывает триггер по главам.
CREATE OR REPLACE FUNCTION public.start_auto_trial()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_prof public.profiles%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  -- Блокировка: две вкладки одновременно не включат пробу дважды.
  SELECT * INTO v_prof FROM public.profiles WHERE user_id = v_uid FOR UPDATE;
  -- Только бесплатный план: у истёкшего Pro свои сообщения о продлении, проба бы их спрятала.
  IF NOT FOUND OR v_prof.plan <> 'free' OR v_prof.trial_used OR v_prof.trial_started_at IS NOT NULL THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.books b
     WHERE b.user_id = v_uid
       AND NOT b.is_sample
       AND (b.words >= 500 OR (b.imported_words > 0 AND b.words > 0))
  ) THEN
    RETURN NULL;
  END IF;

  RETURN public.grant_pro_trial(v_uid, 'auto');
END;
$$;

REVOKE ALL ON FUNCTION public.start_auto_trial() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_auto_trial() TO authenticated, service_role;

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
        p.trial_started_at IS NOT NULL AND p.trial_source IS DISTINCT FROM 'auto' AS trial,
        p.trial_started_at IS NOT NULL AND p.trial_source IS NOT DISTINCT FROM 'auto' AS trial_auto,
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
