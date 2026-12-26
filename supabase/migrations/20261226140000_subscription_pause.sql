-- G-3: пауза подписки Pro вместо отмены (месячный план, 1–3 месяца).
--
-- plan='pro', карта (recurring_inv_id) и cancel_at_period_end=false остаются. После конца оплаченного
-- периода is_paid уже отвечает false (Free), а списания и понижение пропускают профиль до paused_until.
--   paused_until       — дата возобновления и списания;
--   paused_for_expiry  — период, к которому относится пауза. Сменился период, карта, план или отменили
--                        подписку — триггер clear_subscription_pause снимает паузу сам (как clear_annual_renewal),
--                        поэтому activate_payment, apply_refund, админские функции и отмена не меняются.
-- Пишет только set_subscription_pause (cancel-subscription). Тела функций — из последних версий:
-- 20261129102651 (списания, напоминания), 20261129094825 (понижение), 20261226130000 (служебные письма).
-- Можно применять до выкладки функций: пока никого нет на паузе, поведение прежнее.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/subscription_pause.sql.
--
-- ROLLBACK (сначала убедиться, что пауз нет: select count(*) from profiles where paused_until is not null):
--   вернуть тела get_billing_due, claim_billing_attempt, claim_renewal_reminder, release_renewal_reminder,
--   downgrade_expired_subscriptions, claim_service_letters; get_renewal_reminders_due — DROP и создать из
--   20261129102651; затем drop function public.set_subscription_pause(uuid, integer);
--   drop trigger clear_subscription_pause on public.profiles; drop function public.clear_subscription_pause();
--   alter table public.profiles drop column paused_until, drop column paused_for_expiry;

ALTER TABLE public.profiles
  ADD COLUMN paused_until timestamptz,
  ADD COLUMN paused_for_expiry timestamptz,
  ADD CONSTRAINT pause_pair CHECK ((paused_until IS NULL) = (paused_for_expiry IS NULL)),
  -- Переход на год назначен на конец текущего периода: во время паузы его быть не может.
  ADD CONSTRAINT pause_without_annual CHECK (paused_until IS NULL OR annual_renewal_at IS NULL);

CREATE FUNCTION public.clear_subscription_pause()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.paused_until IS NOT NULL AND (
    NEW.plan IS DISTINCT FROM 'pro'
    OR NEW.plan_interval IS DISTINCT FROM 'monthly'
    OR NEW.plan_expires_at IS DISTINCT FROM NEW.paused_for_expiry
    OR NEW.recurring_inv_id IS NULL
    OR NEW.recurring_inv_id IS DISTINCT FROM OLD.recurring_inv_id
    OR NEW.cancel_at_period_end
  ) THEN
    NEW.paused_until := NULL;
    NEW.paused_for_expiry := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.clear_subscription_pause() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER clear_subscription_pause
BEFORE UPDATE OF plan, plan_interval, plan_expires_at, recurring_inv_id, cancel_at_period_end,
  paused_until, paused_for_expiry ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.clear_subscription_pause();

-- p_months: 1–3 — поставить на паузу, 0 — вернуться раньше.
CREATE FUNCTION public.set_subscription_pause(p_user_id uuid, p_months integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  c_system constant uuid := '00000000-0000-0000-0000-000000000000';
  v_profile public.profiles%ROWTYPE;
  v_until   timestamptz;
BEGIN
  IF p_months IS NULL OR p_months NOT BETWEEN 0 AND 3 THEN
    RAISE EXCEPTION 'invalid_pause_months' USING ERRCODE = '22023';
  END IF;

  -- Блокировка строки: claim_billing_attempt не захватит списание посреди оформления паузы.
  SELECT * INTO v_profile FROM public.profiles WHERE user_id = p_user_id FOR UPDATE;

  IF p_months = 0 THEN
    IF v_profile.paused_until IS NULL THEN
      RETURN jsonb_build_object('status', 'not_paused');
    END IF;
    -- Период кончился — дата паузы переносится на сейчас, ближайший запуск планировщика спишет.
    -- Ещё оплачен — пауза снимается целиком, автопродление идёт как раньше.
    v_until := CASE WHEN v_profile.plan_expires_at <= now() THEN LEAST(v_profile.paused_until, now()) END;
    UPDATE public.profiles
       SET paused_until = v_until,
           paused_for_expiry = CASE WHEN v_until IS NOT NULL THEN paused_for_expiry END
     WHERE user_id = p_user_id;
  ELSE
    IF v_profile.plan IS DISTINCT FROM 'pro' OR v_profile.plan_interval IS DISTINCT FROM 'monthly'
      OR v_profile.recurring_inv_id IS NULL OR v_profile.cancel_at_period_end
      OR v_profile.plan_expires_at IS NULL OR v_profile.plan_expires_at <= now()
    THEN
      RETURN jsonb_build_object('status', 'not_eligible');
    END IF;
    IF v_profile.last_billed_expiry = v_profile.plan_expires_at OR public.renewal_pending(v_profile) THEN
      RETURN jsonb_build_object('status', 'renewal_started');
    END IF;
    v_until := v_profile.plan_expires_at + make_interval(months => p_months);
    UPDATE public.profiles
       SET paused_until = v_until, paused_for_expiry = plan_expires_at,
           annual_renewal_at = NULL, annual_renewal_amount = NULL, billing_attempts = 0
     WHERE user_id = p_user_id;
  END IF;

  INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
  VALUES (c_system, 'system', CASE WHEN p_months = 0 THEN 'subscription_pause_ended' ELSE 'subscription_paused' END,
          p_user_id, jsonb_build_object('plan_expires_at', v_profile.plan_expires_at, 'paused_until', v_until,
                                        'months', p_months));

  RETURN jsonb_build_object(
    'status', CASE WHEN p_months = 0 THEN 'resumed' ELSE 'paused' END,
    'paused_until', v_until,
    'plan_expires_at', v_profile.plan_expires_at,
    'grandfathered', v_profile.grandfathered,
    'billing_email', v_profile.billing_email
  );
END;
$$;
REVOKE ALL ON FUNCTION public.set_subscription_pause(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_subscription_pause(uuid, integer) TO service_role;

-- ─── Списания: пока дата паузы впереди (по московскому календарю), не списываем ───

CREATE OR REPLACE FUNCTION public.get_billing_due(p_max_attempts integer DEFAULT 4)
RETURNS TABLE (
  user_id            uuid,
  email              text,
  billing_email      text,
  plan_expires_at    timestamptz,
  recurring_inv_id   text,
  grandfathered      boolean,
  plan_interval      text,
  is_retry           boolean,
  billing_attempts   integer,
  pending_inv_id     text,
  renewal_amount     numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT p.user_id,
         u.email::text,
         p.billing_email,
         p.plan_expires_at,
         p.recurring_inv_id,
         p.grandfathered,
         CASE WHEN p.annual_renewal_at = p.plan_expires_at THEN 'annual' ELSE p.plan_interval END,
         (p.last_billed_expiry IS NOT DISTINCT FROM p.plan_expires_at) AS is_retry,
         p.billing_attempts,
         (SELECT pay.inv_id FROM public.payments pay
           WHERE pay.user_id = p.user_id AND pay.source = 'recurring'
             AND pay.confirmed_at IS NULL AND pay.retry_safe_at IS NULL
             AND (pay.for_expiry = p.plan_expires_at OR (
               pay.for_expiry IS NULL AND p.last_billed_expiry = p.plan_expires_at
               AND pay.paid_at >= p.plan_expires_at - interval '1 day'
             ))
           ORDER BY pay.paid_at DESC, pay.id DESC LIMIT 1) AS pending_inv_id,
         CASE WHEN p.annual_renewal_at = p.plan_expires_at THEN p.annual_renewal_amount END
    FROM public.profiles p
    LEFT JOIN auth.users u ON u.id = p.user_id
   WHERE p.plan = 'pro'
     AND p.cancel_at_period_end = false
     AND p.recurring_inv_id IS NOT NULL
     AND p.plan_expires_at IS NOT NULL
     AND (p.plan_expires_at AT TIME ZONE 'Europe/Moscow')::date <= (now() AT TIME ZONE 'Europe/Moscow')::date
     AND (p.paused_until IS NULL
       OR (p.paused_until AT TIME ZONE 'Europe/Moscow')::date <= (now() AT TIME ZONE 'Europe/Moscow')::date)
     AND (u.banned_until IS NULL OR u.banned_until <= now())
     AND (
       p.last_billed_expiry IS DISTINCT FROM p.plan_expires_at
       OR (p.billing_attempts < p_max_attempts
           AND (p.last_billed_at IS NULL OR p.last_billed_at < now() - interval '20 hours'))
     )
   ORDER BY p.plan_expires_at;
$$;

CREATE OR REPLACE FUNCTION public.claim_billing_attempt(
  p_user_id      uuid,
  p_expiry       timestamptz,
  p_max_attempts integer DEFAULT 4,
  p_expected_interval text DEFAULT NULL,
  p_expected_amount numeric DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_attempt integer;
BEGIN
  UPDATE public.profiles
     SET billing_attempts = CASE
           WHEN last_billed_expiry IS DISTINCT FROM plan_expires_at THEN 1
           ELSE billing_attempts + 1
         END,
         last_billed_expiry = plan_expires_at,
         last_billed_at = now()
   WHERE user_id = p_user_id
     AND plan = 'pro'
     AND cancel_at_period_end = false
     AND recurring_inv_id IS NOT NULL
     AND plan_expires_at = p_expiry
     AND (paused_until IS NULL
       OR (paused_until AT TIME ZONE 'Europe/Moscow')::date <= (now() AT TIME ZONE 'Europe/Moscow')::date)
     AND (p_expected_interval IS NULL OR (
       p_expected_interval = CASE WHEN annual_renewal_at = plan_expires_at THEN 'annual' ELSE plan_interval END
       AND p_expected_amount IS NOT DISTINCT FROM
         CASE WHEN annual_renewal_at = plan_expires_at THEN annual_renewal_amount END
     ))
     AND NOT EXISTS (
       SELECT 1 FROM public.payments pay
        WHERE pay.user_id = p_user_id AND pay.refunded_at IS NOT NULL
          AND pay.refund_finalized_at IS NULL AND pay.duplicate_reason IS NULL
          AND pay.refund_claimed_expiry = profiles.plan_expires_at
          AND pay.refund_claimed_mandate = profiles.recurring_inv_id
     )
     AND NOT EXISTS (
       SELECT 1 FROM auth.users u
        WHERE u.id = p_user_id AND u.banned_until > now()
     )
     AND (
       last_billed_expiry IS DISTINCT FROM plan_expires_at
       OR (billing_attempts < p_max_attempts
           AND (last_billed_at IS NULL OR last_billed_at < now() - interval '20 hours'))
     )
  RETURNING billing_attempts INTO v_attempt;
  RETURN v_attempt;
END;
$$;

-- ─── Понижение: пауза не повод забирать карту ───

CREATE OR REPLACE FUNCTION public.downgrade_expired_subscriptions(
  p_grace interval DEFAULT interval '3 days',
  p_max_attempts integer DEFAULT 4
)
RETURNS TABLE (user_id uuid, old_expires_at timestamptz, reason text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  WITH d AS (
    UPDATE public.profiles p
       SET plan = 'free', plan_expires_at = NULL, cancel_at_period_end = false,
           recurring_inv_id = NULL, last_billed_expiry = NULL, billing_attempts = 0,
           last_billed_at = NULL, renewal_reminder_sent_for = NULL, grandfathered = false
      FROM public.profiles o
     WHERE o.user_id = p.user_id
       AND p.plan = 'pro'
       AND p.plan_expires_at IS NOT NULL
       AND (p.paused_until IS NULL
         OR (p.paused_until AT TIME ZONE 'Europe/Moscow')::date <= (now() AT TIME ZONE 'Europe/Moscow')::date)
       AND NOT EXISTS (
         SELECT 1 FROM public.payments pay
          WHERE pay.user_id = p.user_id AND pay.source = 'recurring'
            AND pay.confirmed_at IS NULL AND pay.retry_safe_at IS NULL
            AND (pay.for_expiry = p.plan_expires_at OR (
              pay.for_expiry IS NULL AND p.last_billed_expiry = p.plan_expires_at
              AND pay.paid_at >= p.plan_expires_at - interval '1 day'
            ))
       )
       AND (
         (p.cancel_at_period_end AND p.plan_expires_at < now())
         OR (p.plan_expires_at < now() - p_grace
             AND (p.last_billed_at IS NULL OR p.last_billed_at < now() - interval '20 hours')
             AND (
               p.recurring_inv_id IS NULL OR p_max_attempts = 0
               OR (p.last_billed_expiry = p.plan_expires_at AND p.billing_attempts >= p_max_attempts)
               OR EXISTS (
                 SELECT 1 FROM auth.users u WHERE u.id = p.user_id AND u.banned_until > now()
               )
             ))
       )
    RETURNING p.user_id AS uid, o.plan_expires_at AS old_exp, o.cancel_at_period_end AS was_cancelled,
              o.billing_attempts AS attempts
  ), audit AS (
    INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
    SELECT '00000000-0000-0000-0000-000000000000'::uuid, 'system',
           CASE WHEN d.was_cancelled THEN 'subscription_expired' ELSE 'subscription_lapsed' END,
           d.uid,
           jsonb_build_object('plan_expires_at', d.old_exp, 'billing_attempts', d.attempts)
      FROM d
  )
  SELECT d.uid, d.old_exp, CASE WHEN d.was_cancelled THEN 'cancelled' ELSE 'payment_failed' END
    FROM d;
END;
$$;

-- ─── Напоминание перед списанием: у паузы дата списания — paused_until ───
-- В plan_expires_at возвращается дата списания; resumes — это конец паузы.

DROP FUNCTION public.get_renewal_reminders_due();
CREATE FUNCTION public.get_renewal_reminders_due()
RETURNS TABLE (
  user_id         uuid,
  email           text,
  billing_email   text,
  plan_expires_at timestamptz,
  plan_interval   text,
  grandfathered   boolean,
  renewal_amount  numeric,
  resumes         boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT p.user_id, u.email::text, p.billing_email, COALESCE(p.paused_until, p.plan_expires_at),
         CASE WHEN p.annual_renewal_at = p.plan_expires_at THEN 'annual' ELSE p.plan_interval END,
         p.grandfathered,
         CASE WHEN p.annual_renewal_at = p.plan_expires_at THEN p.annual_renewal_amount END,
         p.paused_until IS NOT NULL
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.user_id
   WHERE p.plan = 'pro'
     AND p.cancel_at_period_end = false
     AND p.recurring_inv_id IS NOT NULL
     AND COALESCE(p.paused_until, p.plan_expires_at) > now()
     AND (COALESCE(p.paused_until, p.plan_expires_at) AT TIME ZONE 'Europe/Moscow')::date
         - (now() AT TIME ZONE 'Europe/Moscow')::date BETWEEN 1 AND 3
     AND p.renewal_reminder_sent_for IS DISTINCT FROM COALESCE(p.paused_until, p.plan_expires_at)
     AND (u.banned_until IS NULL OR u.banned_until <= now())
     AND (u.email IS NOT NULL OR p.billing_email IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION public.get_renewal_reminders_due() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_renewal_reminders_due() TO service_role;

CREATE OR REPLACE FUNCTION public.claim_renewal_reminder(
  p_user_id uuid,
  p_expiry timestamptz,
  p_expected_interval text DEFAULT NULL,
  p_expected_amount numeric DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.profiles
     SET renewal_reminder_sent_for = COALESCE(paused_until, plan_expires_at)
   WHERE user_id = p_user_id
     AND COALESCE(paused_until, plan_expires_at) = p_expiry
     AND plan = 'pro' AND NOT cancel_at_period_end AND recurring_inv_id IS NOT NULL
     AND (p_expected_interval IS NULL OR (
       p_expected_interval = CASE WHEN annual_renewal_at = plan_expires_at THEN 'annual' ELSE plan_interval END
       AND p_expected_amount IS NOT DISTINCT FROM
         CASE WHEN annual_renewal_at = plan_expires_at THEN annual_renewal_amount END
     ))
     AND renewal_reminder_sent_for IS DISTINCT FROM COALESCE(paused_until, plan_expires_at);
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_renewal_reminder(
  p_user_id uuid,
  p_expiry timestamptz,
  p_expected_interval text DEFAULT NULL,
  p_expected_amount numeric DEFAULT NULL
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  UPDATE public.profiles
     SET renewal_reminder_sent_for = NULL
   WHERE user_id = p_user_id AND COALESCE(paused_until, plan_expires_at) = p_expiry AND renewal_reminder_sent_for = p_expiry
     AND (p_expected_interval IS NULL OR (
       p_expected_interval = CASE WHEN annual_renewal_at = plan_expires_at THEN 'annual' ELSE plan_interval END
       AND p_expected_amount IS NOT DISTINCT FROM
         CASE WHEN annual_renewal_at = plan_expires_at THEN annual_renewal_amount END
     ));
$$;

-- ─── Служебные письма: тело из 20261226130000, добавлен вариант pro_ended «cancelled». Права сохраняются. ───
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
        p.plan_expires_at IS NULL OR p.plan_expires_at > now() OR (NOT p.cancel_at_period_end AND p.charging))))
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
