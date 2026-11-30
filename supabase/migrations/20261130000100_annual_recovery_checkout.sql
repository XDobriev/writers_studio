-- The failure-notice cooldown can start after the invoice was created. A safe
-- retry recorded after that marker proves the attempt was checked. Keep the existing
-- mandate until a replacement payment actually confirms.
CREATE FUNCTION public.can_recover_declined_annual_renewal(p_user_id uuid, p_expected_expiry timestamptz)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_profile.plan <> 'pro' OR v_profile.plan_interval <> 'monthly'
    OR v_profile.cancel_at_period_end OR v_profile.annual_renewal_at IS NULL
    OR v_profile.annual_renewal_at IS DISTINCT FROM p_expected_expiry
    OR v_profile.plan_expires_at > now()
    OR v_profile.last_billed_expiry IS DISTINCT FROM v_profile.plan_expires_at
    OR public.renewal_pending(v_profile)
    OR NOT EXISTS (
      SELECT 1 FROM public.payments pay
       WHERE pay.user_id = p_user_id AND pay.source = 'recurring'
         AND pay.for_expiry = v_profile.plan_expires_at
         AND pay.plan = 'pro_annual'
         AND GREATEST(pay.paid_at, pay.retry_safe_at) >= v_profile.last_billed_at
         AND pay.retry_safe_at IS NOT NULL AND pay.confirmed_at IS NULL
    )
  THEN
    RETURN false;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.can_recover_declined_annual_renewal(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_recover_declined_annual_renewal(uuid, timestamptz) TO service_role;

CREATE FUNCTION public.mark_recurring_retry_safe(p_inv_id text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  UPDATE public.payments SET retry_safe_at = clock_timestamp()
   WHERE inv_id = p_inv_id AND source = 'recurring'
     AND confirmed_at IS NULL AND retry_safe_at IS NULL;
$$;

REVOKE ALL ON FUNCTION public.mark_recurring_retry_safe(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_recurring_retry_safe(text) TO service_role;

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
  ELSIF v_pay.source = 'checkout' AND p_plan IN ('pro', 'pro_annual') AND v_pay.for_expiry IS NOT NULL AND (
    v_prof.plan = 'lifetime'
    OR (v_prof.plan = 'pro' AND v_prof.plan_expires_at > v_pay.for_expiry)
    OR EXISTS (
      SELECT 1 FROM public.payments paid
       WHERE paid.user_id = p_user_id AND paid.id <> v_pay.id AND paid.for_expiry = v_pay.for_expiry
         AND paid.confirmed_at IS NOT NULL AND paid.duplicate_reason IS NULL
         AND paid.refund_finalized_at IS NULL
    )
  ) THEN
    -- The original charge or another recovery checkout already renewed this period.
    v_dup := 'period_already_paid';
  END IF;

  IF v_dup IS NOT NULL THEN
    UPDATE public.payments SET duplicate_reason = v_dup WHERE id = v_pay.id;
    INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
    VALUES (c_system, 'system',
            CASE WHEN v_pay.source = 'recurring' THEN 'recurring_duplicate' ELSE 'checkout_duplicate' END,
            p_user_id,
            jsonb_build_object('inv_id', p_inv_id, 'amount', p_amount::text, 'plan', p_plan,
                               'reason', v_dup, 'for_expiry', v_pay.for_expiry,
                               'profile_plan', v_prof.plan, 'plan_expires_at', v_prof.plan_expires_at));
    RETURN jsonb_build_object('status', 'duplicate_period', 'reason', v_dup, 'source', v_pay.source);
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
