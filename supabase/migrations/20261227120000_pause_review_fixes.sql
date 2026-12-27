-- Ревью паузы подписки (G-3). Права и подписи функций не меняются, данные тоже.
--   claim_service_letters        — письма о пробе не обещают «ничего не спишется» тому, у кого карта привязана;
--   extend_plan                  — подаренные дни не снимают паузу и не приближают списание;
--   schedule_annual_pro_renewal  — на паузе отвечает not_eligible, а не ошибкой базы;
--   get_admin_cancellations      — паузы не считаются отменами в «По причинам».
-- Тела — из последних версий: 20261226140000, 20261129102651, 20261022000700; extend_plan — из 0028 с проверкой
-- is_admin(), которую поставила 202607022 (сверено с боевой базой 27.12.2026).
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/subscription_pause.sql.
-- ROLLBACK: вернуть тела из этих файлов.

CREATE OR REPLACE FUNCTION public.claim_service_letters(p_cancelled_by uuid DEFAULT NULL)
RETURNS TABLE (user_id uuid, letter text, ends_at timestamptz, email text, variant text)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH people AS (
    SELECT p.*, u.created_at AS registered_at, public.renewal_pending(p) AS charging,
      -- О деньгах пишем и на адрес со страницы оплаты: у вошедших через Telegram и VK своего нет.
      public.letters_address(u.email, u.email_confirmed_at, NULL) AS own_email,
      public.letters_address(u.email, u.email_confirmed_at, p.billing_email) AS paid_email
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.user_id
    WHERE NOT p.is_test
      AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until < now())
      AND (p_cancelled_by IS NULL OR p.user_id = p_cancelled_by)
  ),
  trials AS (
    SELECT * FROM people p
    WHERE p.trial_ends_at > now()
      -- Уже оплатившему Pro или Lifetime о пробе не пишем.
      AND NOT (p.plan = 'lifetime' OR (p.plan = 'pro' AND (
        p.plan_expires_at IS NULL OR p.plan_expires_at > now()
        -- Карта привязана и спишет: пауза или повторы после отказа банка. «Ничего не спишется» — неправда.
        OR (NOT p.cancel_at_period_end AND (p.recurring_inv_id IS NOT NULL OR p.charging)))))
  ),
  due AS (
    SELECT t.user_id, 'trial_started' AS letter, t.trial_ends_at AS ends_at, t.own_email AS email, t.trial_source AS variant
    FROM trials t
    WHERE p_cancelled_by IS NULL AND t.trial_started_at > now() - interval '36 hours'
      -- Сегодня уже ушло приветствие: письмо о пробе ждёт утра, поэтому и окно больше суток.
      AND NOT EXISTS (
        SELECT 1 FROM private.service_letters s
         WHERE s.user_id = t.user_id AND s.letter = 'welcome'
           AND (s.sent_at AT TIME ZONE 'Europe/Moscow')::date = (now() AT TIME ZONE 'Europe/Moscow')::date)
    UNION ALL
    -- Приветствие. Кто сразу включил пробу или оплатил, получает письмо об этом, а не два подряд.
    SELECT p.user_id, 'welcome', p.registered_at, p.own_email,
      CASE WHEN EXISTS (SELECT 1 FROM public.books b WHERE b.user_id = p.user_id AND NOT b.is_sample) THEN 'has_book' END
    FROM people p
    WHERE p_cancelled_by IS NULL
      AND p.registered_at > now() - interval '24 hours'
      AND p.trial_started_at IS NULL
      AND NOT public.is_paid(p.user_id)
    UNION ALL
    -- Накануне по московскому календарю.
    SELECT t.user_id, 'trial_ending', t.trial_ends_at, t.own_email, NULL
    FROM trials t
    WHERE p_cancelled_by IS NULL
      AND (t.trial_ends_at AT TIME ZONE 'Europe/Moscow')::date = (now() AT TIME ZONE 'Europe/Moscow')::date + 1
    UNION ALL
    -- «Новых списаний не будет» — неправда, пока идёт уже начатое списание.
    SELECT p.user_id, 'renewal_cancelled', p.plan_expires_at, p.paid_email, NULL
    FROM people p
    WHERE p.plan = 'pro' AND p.cancel_at_period_end AND p.recurring_inv_id IS NOT NULL
      AND p.plan_expires_at > now() AND NOT p.charging
      -- По расписанию — повтор для тех, кто отменил сам, а письмо сразу не ушло.
      AND (p_cancelled_by IS NOT NULL OR EXISTS (
        SELECT 1 FROM public.admin_audit_log a
         WHERE a.target_user_id = p.user_id AND a.action = 'subscription_cancelled'
           AND a.created_at > now() - interval '2 days'))
    UNION ALL
    -- Возврат денег сюда не попадает: у него своё действие в журнале.
    SELECT p.user_id, 'pro_ended', (a.payload ->> 'plan_expires_at')::timestamptz, p.paid_email,
      CASE
        -- Отменил уже после конца периода, то есть из паузы: это письмо об отмене, а не «период закончился».
        WHEN a.action = 'subscription_expired' AND EXISTS (
          SELECT 1 FROM public.admin_audit_log c
           WHERE c.target_user_id = p.user_id AND c.action = 'subscription_cancelled'
             AND (c.payload ->> 'plan_expires_at')::timestamptz = (a.payload ->> 'plan_expires_at')::timestamptz
             AND c.created_at > (a.payload ->> 'plan_expires_at')::timestamptz) THEN 'cancelled'
        WHEN p.billing_failure_notified_for = (a.payload ->> 'plan_expires_at')::timestamptz THEN 'declined'
      END
    FROM people p
    JOIN public.admin_audit_log a ON a.target_user_id = p.user_id
    WHERE p_cancelled_by IS NULL
      AND a.action IN ('subscription_expired', 'subscription_lapsed')
      AND a.created_at > now() - interval '2 days'
      -- Успел оплатить снова или включил пробу: бесплатного плана у него нет.
      AND NOT public.is_paid(p.user_id)
  ),
  claimed AS (
    INSERT INTO private.service_letters AS s (user_id, letter, ends_at)
    SELECT d.user_id, d.letter, d.ends_at FROM due d
    WHERE d.email IS NOT NULL AND d.ends_at IS NOT NULL
    ON CONFLICT DO NOTHING
    RETURNING s.user_id, s.letter, s.ends_at
  )
  SELECT DISTINCT ON (c.user_id, c.letter, c.ends_at) c.user_id, c.letter, c.ends_at, d.email, d.variant
  FROM claimed c
  JOIN due d ON d.user_id = c.user_id AND d.letter = c.letter AND d.ends_at = c.ends_at;
$$;

CREATE OR REPLACE FUNCTION public.extend_plan(
  target_user_id uuid,
  days           integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_email text;
  v_caller_id   uuid;
  v_current_exp timestamptz;
  v_new_exp     timestamptz;
BEGIN
  SELECT LOWER(value) INTO v_admin_email FROM public.app_config WHERE key = 'admin_email';
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  v_caller_id := auth.uid();

  SELECT plan_expires_at INTO v_current_exp
  FROM public.profiles WHERE user_id = target_user_id;

  v_new_exp := GREATEST(COALESCE(v_current_exp, now()), now())
               + (days || ' days')::interval;

  UPDATE public.profiles
  SET plan = 'pro', plan_expires_at = v_new_exp,
      -- Обещанная дата списания позже нового срока — пауза остаётся. Иначе её снимет clear_subscription_pause.
      paused_for_expiry = CASE WHEN paused_until > v_new_exp THEN v_new_exp ELSE paused_for_expiry END
  WHERE user_id = target_user_id;

  INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
  VALUES (
    v_caller_id,
    v_admin_email,
    'extend_plan',
    target_user_id,
    jsonb_build_object('days', days, 'new_expires_at', v_new_exp)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.schedule_annual_pro_renewal(
  p_user_id uuid,
  p_expected_expiry timestamptz,
  p_amount numeric,
  p_expected_grandfathered boolean,
  p_consent_version text,
  p_consent_text text,
  p_ip text,
  p_user_agent text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_profile.plan <> 'pro' OR v_profile.plan_interval <> 'monthly'
    OR v_profile.recurring_inv_id IS NULL OR v_profile.cancel_at_period_end
    OR v_profile.plan_expires_at IS NULL OR (p_amount IS NOT NULL AND v_profile.plan_expires_at <= now())
    -- На паузе перехода на год нет (ограничение pause_without_annual).
    OR (p_amount IS NOT NULL AND v_profile.paused_until IS NOT NULL)
  THEN
    RETURN jsonb_build_object('status', 'not_eligible');
  END IF;

  IF v_profile.plan_expires_at IS DISTINCT FROM p_expected_expiry
    OR (p_amount IS NOT NULL AND p_expected_grandfathered IS NOT NULL
        AND v_profile.grandfathered IS DISTINCT FROM p_expected_grandfathered)
  THEN
    RETURN jsonb_build_object('status', 'terms_changed');
  END IF;

  IF v_profile.annual_renewal_at = v_profile.plan_expires_at AND v_profile.annual_renewal_amount = p_amount THEN
    RETURN jsonb_build_object('status', 'scheduled', 'renewal_at', v_profile.annual_renewal_at, 'amount', p_amount);
  END IF;
  IF v_profile.last_billed_expiry = v_profile.plan_expires_at THEN
    RETURN jsonb_build_object('status', 'renewal_started');
  END IF;

  IF p_amount IS NULL THEN
    UPDATE public.profiles SET annual_renewal_at = NULL, annual_renewal_amount = NULL, renewal_reminder_sent_for = NULL
     WHERE user_id = p_user_id AND annual_renewal_at IS NOT NULL;
    RETURN jsonb_build_object('status', 'cancelled');
  END IF;

  INSERT INTO public.recurring_consents (user_id, plan, inv_id, consent_version, consent_text, ip, user_agent)
  VALUES (p_user_id, 'pro_annual', v_profile.recurring_inv_id, p_consent_version, p_consent_text, p_ip, p_user_agent);

  UPDATE public.profiles
     SET annual_renewal_at = v_profile.plan_expires_at, annual_renewal_amount = p_amount,
         renewal_reminder_sent_for = NULL
   WHERE user_id = p_user_id;
  RETURN jsonb_build_object('status', 'scheduled', 'renewal_at', v_profile.plan_expires_at, 'amount', p_amount);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_admin_cancellations()
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;

  RETURN json_build_object(
    'by_reason', (
      SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json)
      FROM (
        SELECT cr.reason, COUNT(*)::int AS count
        FROM public.cancellation_reasons cr
        LEFT JOIN public.profiles p ON p.user_id = cr.user_id
        WHERE COALESCE(p.is_test, false) = false
          AND cr.plan IS DISTINCT FROM 'pro_pause' -- пауза — не отмена
        GROUP BY cr.reason
        ORDER BY COUNT(*) DESC
      ) t
    ),
    'recent', (
      SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json)
      FROM (
        SELECT cr.id, cr.reason, cr.comment, cr.plan, cr.created_at, u.email::text AS email
        FROM public.cancellation_reasons cr
        LEFT JOIN auth.users u ON u.id = cr.user_id
        LEFT JOIN public.profiles p ON p.user_id = cr.user_id
        WHERE COALESCE(p.is_test, false) = false
        ORDER BY cr.created_at DESC
        LIMIT 20
      ) t
    )
  );
END;
$$;
