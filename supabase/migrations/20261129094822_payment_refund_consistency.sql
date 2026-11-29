-- Capture the exact prior entitlement before calendar arithmetic.
ALTER TABLE public.payments
  ADD COLUMN pro_expires_before timestamptz,
  ADD COLUMN pro_expires_after timestamptz,
  ADD COLUMN refund_review_reason text,
  ADD COLUMN refund_finalized_at timestamptz,
  ADD COLUMN refund_checked_at timestamptz,
  ADD COLUMN refund_claimed_expiry timestamptz,
  ADD COLUMN refund_claimed_mandate text,
  ADD COLUMN manual_refund_required boolean NOT NULL DEFAULT false;

UPDATE public.payments pay SET manual_refund_required = true
  FROM public.admin_audit_log entry
 WHERE entry.action = 'payment_on_lifetime' AND entry.payload ->> 'inv_id' = pay.inv_id;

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
      WHEN v_prof.plan = 'pro' AND v_prof.plan_expires_at IS NOT NULL AND v_prof.plan_expires_at > now()
        THEN v_prof.plan_expires_at
      ELSE now()
    END;
    v_new_exp := v_base + CASE WHEN p_plan = 'pro_annual' THEN interval '1 year' ELSE interval '1 month' END;
    UPDATE public.payments
       SET pro_expires_before = CASE WHEN v_prof.plan = 'pro' THEN v_prof.plan_expires_at END,
           pro_expires_after = v_new_exp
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
      -- Дочерний рекуррентный платёж: продлеваем, цепочку и интервал не трогаем.
      UPDATE public.profiles
         SET plan = 'pro',
             plan_expires_at = v_new_exp,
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
       SET plan_expires_at = v_new, recurring_inv_id = NULL, cancel_at_period_end = false,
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

-- The browser invokes these RPCs as authenticated. Both check public.is_admin().
GRANT EXECUTE ON FUNCTION public.get_admin_audit_log() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_revenue() TO authenticated;
