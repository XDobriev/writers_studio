ALTER TABLE public.payments ADD COLUMN pro_interval_before text
  CHECK (pro_interval_before IN ('monthly', 'annual'));

ALTER TABLE public.profiles
  ADD COLUMN annual_renewal_at timestamptz,
  ADD COLUMN annual_renewal_amount numeric(10,2),
  ADD CONSTRAINT annual_renewal_pair CHECK (
    (annual_renewal_at IS NULL AND annual_renewal_amount IS NULL)
    OR (annual_renewal_at IS NOT NULL AND annual_renewal_amount IS NOT NULL AND annual_renewal_amount > 0)
  );

-- A transition belongs to exactly one paid period and mandate.
CREATE FUNCTION public.clear_annual_renewal()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.annual_renewal_at IS NOT NULL AND (
    NEW.plan IS DISTINCT FROM 'pro'
    OR NEW.plan_interval IS DISTINCT FROM 'monthly'
    OR NEW.plan_expires_at IS DISTINCT FROM NEW.annual_renewal_at
    OR NEW.recurring_inv_id IS NULL
    OR NEW.recurring_inv_id IS DISTINCT FROM OLD.recurring_inv_id
    OR NEW.cancel_at_period_end
  ) THEN
    NEW.annual_renewal_at := NULL;
    NEW.annual_renewal_amount := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER clear_annual_renewal
BEFORE UPDATE OF plan, plan_interval, plan_expires_at, recurring_inv_id, cancel_at_period_end ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.clear_annual_renewal();

CREATE FUNCTION public.schedule_annual_pro_renewal(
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

REVOKE ALL ON FUNCTION public.schedule_annual_pro_renewal(uuid, timestamptz, numeric, boolean, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_annual_pro_renewal(uuid, timestamptz, numeric, boolean, text, text, text, text)
  TO service_role;

DROP FUNCTION public.get_billing_due(integer);
CREATE FUNCTION public.get_billing_due(p_max_attempts integer DEFAULT 4)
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
     AND (u.banned_until IS NULL OR u.banned_until <= now())
     AND (
       p.last_billed_expiry IS DISTINCT FROM p.plan_expires_at
       OR (p.billing_attempts < p_max_attempts
           AND (p.last_billed_at IS NULL OR p.last_billed_at < now() - interval '20 hours'))
     )
   ORDER BY p.plan_expires_at;
$$;

REVOKE ALL ON FUNCTION public.get_billing_due(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_billing_due(integer) TO service_role;

DROP FUNCTION public.claim_billing_attempt(uuid, timestamptz, integer);
CREATE FUNCTION public.claim_billing_attempt(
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

REVOKE ALL ON FUNCTION public.claim_billing_attempt(uuid, timestamptz, integer, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_billing_attempt(uuid, timestamptz, integer, text, numeric) TO service_role;

DROP FUNCTION IF EXISTS public.get_renewal_reminders_due();
CREATE FUNCTION public.get_renewal_reminders_due()
RETURNS TABLE (
  user_id         uuid,
  email           text,
  billing_email   text,
  plan_expires_at timestamptz,
  plan_interval   text,
  grandfathered   boolean,
  renewal_amount  numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT p.user_id, u.email::text, p.billing_email, p.plan_expires_at,
         CASE WHEN p.annual_renewal_at = p.plan_expires_at THEN 'annual' ELSE p.plan_interval END,
         p.grandfathered,
         CASE WHEN p.annual_renewal_at = p.plan_expires_at THEN p.annual_renewal_amount END
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.user_id
   WHERE p.plan = 'pro'
     AND p.cancel_at_period_end = false
     AND p.recurring_inv_id IS NOT NULL
     AND p.plan_expires_at > now()
     AND (p.plan_expires_at AT TIME ZONE 'Europe/Moscow')::date
         - (now() AT TIME ZONE 'Europe/Moscow')::date BETWEEN 1 AND 3
     AND p.renewal_reminder_sent_for IS DISTINCT FROM p.plan_expires_at
     AND (u.banned_until IS NULL OR u.banned_until <= now())
     AND (u.email IS NOT NULL OR p.billing_email IS NOT NULL);
$$;

REVOKE ALL ON FUNCTION public.get_renewal_reminders_due() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_renewal_reminders_due() TO service_role;

DROP FUNCTION public.claim_renewal_reminder(uuid, timestamptz);
CREATE FUNCTION public.claim_renewal_reminder(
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
     SET renewal_reminder_sent_for = plan_expires_at
   WHERE user_id = p_user_id
     AND plan_expires_at = p_expiry
     AND plan = 'pro' AND NOT cancel_at_period_end AND recurring_inv_id IS NOT NULL
     AND (p_expected_interval IS NULL OR (
       p_expected_interval = CASE WHEN annual_renewal_at = plan_expires_at THEN 'annual' ELSE plan_interval END
       AND p_expected_amount IS NOT DISTINCT FROM
         CASE WHEN annual_renewal_at = plan_expires_at THEN annual_renewal_amount END
     ))
     AND renewal_reminder_sent_for IS DISTINCT FROM plan_expires_at;
  RETURN FOUND;
END;
$$;

DROP FUNCTION public.release_renewal_reminder(uuid, timestamptz);
CREATE FUNCTION public.release_renewal_reminder(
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
   WHERE user_id = p_user_id AND plan_expires_at = p_expiry AND renewal_reminder_sent_for = p_expiry
     AND (p_expected_interval IS NULL OR (
       p_expected_interval = CASE WHEN annual_renewal_at = plan_expires_at THEN 'annual' ELSE plan_interval END
       AND p_expected_amount IS NOT DISTINCT FROM
         CASE WHEN annual_renewal_at = plan_expires_at THEN annual_renewal_amount END
     ));
$$;

REVOKE ALL ON FUNCTION public.claim_renewal_reminder(uuid, timestamptz, text, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_renewal_reminder(uuid, timestamptz, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_renewal_reminder(uuid, timestamptz, text, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_renewal_reminder(uuid, timestamptz, text, numeric) TO service_role;

CREATE OR REPLACE FUNCTION public.activate_payment(
  p_inv_id      text,
  p_user_id     uuid,
  p_plan        text,
  p_amount      numeric,
  p_grandfather boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  c_system   constant uuid := '00000000-0000-0000-0000-000000000000';
  v_pay      public.payments%ROWTYPE;
  v_prof     public.profiles%ROWTYPE;
  v_slots    integer;
  v_oversold boolean := false;
  v_base     timestamptz;
  v_new_exp  timestamptz;
  v_mandate  boolean;
  v_dup      text;
BEGIN
  IF p_plan NOT IN ('pro', 'pro_annual', 'lifetime') THEN
    RAISE EXCEPTION 'unknown_plan: %', p_plan USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.payments (inv_id, user_id, amount, plan, paid_at, source)
  VALUES (p_inv_id, p_user_id, p_amount, p_plan, now(), 'checkout')
  ON CONFLICT (inv_id) DO NOTHING;

  UPDATE public.payments
     SET confirmed_at = now(), amount = p_amount, plan = p_plan
   WHERE inv_id = p_inv_id AND confirmed_at IS NULL
  RETURNING * INTO v_pay;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'duplicate');
  END IF;

  IF v_pay.user_id IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'payment_user_mismatch' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_pay.source = 'recurring' THEN
    v_dup := CASE
      WHEN v_prof.plan <> 'pro' OR v_prof.recurring_inv_id IS NULL OR v_prof.cancel_at_period_end
        THEN 'subscription_inactive'
      WHEN v_pay.for_expiry IS NOT NULL AND v_prof.plan_expires_at IS DISTINCT FROM v_pay.for_expiry
        THEN 'period_already_paid'
      WHEN p_plan = 'pro_annual' AND v_prof.plan_interval = 'monthly'
        AND (v_pay.for_expiry IS NULL OR v_prof.annual_renewal_at IS DISTINCT FROM v_pay.for_expiry)
        THEN 'subscription_inactive'
    END;
    IF v_dup IS NOT NULL THEN
      UPDATE public.payments SET duplicate_reason = v_dup WHERE id = v_pay.id;
      INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
      VALUES (c_system, 'system', 'recurring_duplicate', p_user_id,
              jsonb_build_object('inv_id', p_inv_id, 'amount', p_amount::text, 'plan', p_plan,
                                 'reason', v_dup, 'for_expiry', v_pay.for_expiry,
                                 'profile_plan', v_prof.plan, 'plan_expires_at', v_prof.plan_expires_at));
      RETURN jsonb_build_object('status', 'duplicate_period', 'reason', v_dup, 'source', v_pay.source);
    END IF;
  END IF;

  IF p_plan = 'lifetime' THEN
    UPDATE public.app_settings
       SET value = (value::integer - 1)::text
     WHERE key = 'lifetime_slots_remaining' AND value::integer > 0
    RETURNING value::integer INTO v_slots;

    IF NOT FOUND THEN
      -- Деньги уже списаны: перепродать один слот лучше, чем держать чужие деньги без плана.
      v_oversold := true;
      INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
      VALUES (c_system, 'system', 'lifetime_oversold', p_user_id,
              jsonb_build_object('inv_id', p_inv_id, 'amount', p_amount));
    END IF;

    -- Lifetime закрывает рекуррент: recurring_inv_id = NULL, scheduler больше не спишет.
    UPDATE public.profiles
       SET plan = 'lifetime', plan_expires_at = NULL, cancel_at_period_end = false,
           recurring_inv_id = NULL, last_billed_expiry = NULL, billing_attempts = 0,
           last_billed_at = NULL, renewal_reminder_sent_for = NULL
     WHERE user_id = p_user_id;
    v_new_exp := NULL;

  ELSIF v_prof.plan = 'lifetime' THEN
    UPDATE public.payments SET manual_refund_required = true WHERE id = v_pay.id;
    -- Pro поверх Lifetime (старая ссылка оплаты): Lifetime не понижаем, админ оформляет возврат.
    INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
    VALUES (c_system, 'system', 'payment_on_lifetime', p_user_id,
            jsonb_build_object('inv_id', p_inv_id, 'amount', p_amount, 'plan', p_plan));
    INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
    VALUES (c_system, 'system', 'payment_received', p_user_id,
            jsonb_build_object('amount', p_amount::text, 'plan', p_plan, 'inv_id', p_inv_id,
                               'provider', 'robokassa', 'source', v_pay.source, 'note', 'lifetime_kept'));
    RETURN jsonb_build_object('status', 'lifetime_kept', 'plan', 'lifetime', 'source', v_pay.source);

  ELSE
    v_base := CASE
      WHEN v_pay.source = 'recurring' AND p_plan = 'pro_annual'
        AND v_prof.annual_renewal_at = v_pay.for_expiry THEN v_pay.for_expiry
      WHEN v_prof.plan = 'pro' AND v_prof.plan_expires_at IS NOT NULL AND v_prof.plan_expires_at > now()
        THEN v_prof.plan_expires_at
      ELSE now()
    END;
    v_new_exp := v_base + CASE WHEN p_plan = 'pro_annual' THEN interval '1 year' ELSE interval '1 month' END;
    UPDATE public.payments
       SET pro_expires_before = CASE WHEN v_prof.plan = 'pro' THEN v_prof.plan_expires_at END,
           pro_expires_after = v_new_exp,
           pro_interval_before = CASE WHEN v_prof.plan = 'pro' THEN v_prof.plan_interval END
     WHERE id = v_pay.id;

    IF v_pay.source = 'checkout' THEN
      -- Новый счёт = новый мандат: всегда перезаписываем родителя цепочки и интервал,
      -- сбрасываем маркеры прошлого цикла. NULL у recurring — строка старого формата
      -- (до 20261022000200): тогда Recurring ставился всегда, считаем мандат есть.
      v_mandate := COALESCE(v_pay.recurring, true);
      UPDATE public.profiles
         SET plan = 'pro',
             plan_expires_at = v_new_exp,
             cancel_at_period_end = false,
             recurring_inv_id = CASE WHEN v_mandate THEN p_inv_id ELSE NULL END,
             plan_interval = CASE WHEN p_plan = 'pro_annual' THEN 'annual' ELSE 'monthly' END,
             last_billed_expiry = NULL,
             billing_attempts = 0,
             last_billed_at = NULL,
             renewal_reminder_sent_for = NULL,
             grandfathered = grandfathered OR COALESCE(p_grandfather, false)
       WHERE user_id = p_user_id;
    ELSE
      -- Годовой период становится текущим только после успешного списания.
      UPDATE public.profiles
         SET plan = 'pro',
             plan_expires_at = v_new_exp,
             plan_interval = CASE WHEN p_plan = 'pro_annual' THEN 'annual' ELSE plan_interval END,
             billing_attempts = 0,
             last_billed_at = NULL
       WHERE user_id = p_user_id;
    END IF;
  END IF;

  INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
  VALUES (c_system, 'system', 'payment_received', p_user_id,
          jsonb_build_object('amount', p_amount::text, 'plan', p_plan, 'inv_id', p_inv_id,
                             'provider', 'robokassa', 'source', v_pay.source,
                             'plan_expires_at', v_new_exp, 'oversold', v_oversold));

  RETURN jsonb_build_object(
    'status', 'activated',
    'plan', CASE WHEN p_plan = 'lifetime' THEN 'lifetime' ELSE 'pro' END,
    'plan_expires_at', v_new_exp,
    'source', v_pay.source,
    'oversold', v_oversold
  );
END;
$$;

REVOKE ALL ON FUNCTION public.activate_payment(text, uuid, text, numeric, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_payment(text, uuid, text, numeric, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.apply_refund(p_payment_id uuid, p_request_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_pay  public.payments%ROWTYPE;
  v_prof public.profiles%ROWTYPE;
  v_new  timestamptz;
  v_plan text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.payments WHERE id = p_payment_id AND duplicate_reason IS NOT NULL) THEN
    RAISE EXCEPTION 'duplicate_payment_not_applicable' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_pay FROM public.payments
   WHERE id = p_payment_id AND refunded_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'refund_not_claimed' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE user_id = v_pay.user_id FOR UPDATE;
  IF v_pay.refund_request_id IS NOT NULL AND v_pay.refund_review_reason IS NULL THEN
    RETURN jsonb_build_object('plan', COALESCE(v_prof.plan, 'free'), 'plan_expires_at', v_prof.plan_expires_at);
  END IF;

  UPDATE public.payments SET refund_request_id = p_request_id, refund_review_reason = NULL WHERE id = v_pay.id;

  IF v_prof.plan IS DISTINCT FROM 'pro' THEN
    RETURN jsonb_build_object('plan', COALESCE(v_prof.plan, 'free'), 'plan_expires_at', v_prof.plan_expires_at);
  END IF;

  v_new := CASE
    WHEN v_pay.pro_expires_after = v_prof.plan_expires_at THEN
      COALESCE(v_pay.for_expiry, v_pay.pro_expires_before)
    WHEN v_pay.pro_expires_after IS NULL AND v_pay.for_expiry IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.payments newer
         WHERE newer.user_id = v_pay.user_id AND newer.confirmed_at > v_pay.confirmed_at
           AND newer.duplicate_reason IS NULL AND newer.refunded_at IS NULL
      ) THEN v_pay.for_expiry
    ELSE v_prof.plan_expires_at
       - CASE WHEN v_pay.plan = 'pro_annual' THEN interval '1 year' ELSE interval '1 month' END
  END;

  IF v_prof.plan_expires_at IS NOT NULL AND v_new > now() THEN
    v_plan := 'pro';
    UPDATE public.profiles
       SET plan_expires_at = v_new,
           plan_interval = CASE WHEN v_pay.pro_expires_after = v_prof.plan_expires_at
                           THEN COALESCE(v_pay.pro_interval_before, plan_interval) ELSE plan_interval END,
           recurring_inv_id = NULL, cancel_at_period_end = false,
           last_billed_expiry = NULL, billing_attempts = 0, last_billed_at = NULL,
           renewal_reminder_sent_for = NULL, grandfathered = false
     WHERE user_id = v_pay.user_id;
  ELSE
    v_plan := 'free';
    v_new := NULL;
    UPDATE public.profiles
       SET plan = 'free', plan_expires_at = NULL, recurring_inv_id = NULL, cancel_at_period_end = false,
           last_billed_expiry = NULL, billing_attempts = 0, last_billed_at = NULL,
           renewal_reminder_sent_for = NULL, grandfathered = false
     WHERE user_id = v_pay.user_id;
  END IF;

  INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
  VALUES ('00000000-0000-0000-0000-000000000000', 'system', 'refund_processed', v_pay.user_id,
          jsonb_build_object('inv_id', v_pay.inv_id, 'amount', v_pay.amount, 'plan', v_pay.plan,
                             'request_id', p_request_id, 'new_plan', v_plan, 'new_expires_at', v_new));

  RETURN jsonb_build_object('plan', v_plan, 'plan_expires_at', v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.apply_refund(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_refund(uuid, text) TO service_role;
