-- A refund claim does not remove a payment's entitlement. Preserve newer
-- payments while any provider refund decision is outstanding.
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
  IF v_pay.refund_finalized_at IS NOT NULL THEN
    RETURN jsonb_build_object('plan', COALESCE(v_prof.plan, 'free'), 'plan_expires_at', v_prof.plan_expires_at,
                              'profile_updated', v_pay.refund_review_reason IS NULL);
  END IF;

  IF v_pay.refund_request_id IS NOT NULL AND v_pay.refund_request_id IS DISTINCT FROM p_request_id THEN
    RAISE EXCEPTION 'refund_request_mismatch' USING ERRCODE = '22023';
  END IF;

  IF v_prof.plan = 'pro' AND EXISTS (
    SELECT 1 FROM public.payments newer
     WHERE newer.user_id = v_pay.user_id
       AND (newer.confirmed_at, newer.id) > (v_pay.confirmed_at, v_pay.id)
       AND newer.duplicate_reason IS NULL
        AND (newer.refunded_at IS NULL OR newer.refund_finalized_at IS NULL)
  ) THEN
    UPDATE public.payments
       SET refund_request_id = p_request_id, refund_finalized_at = now(), refund_review_reason = 'entitlement_changed'
     WHERE id = v_pay.id;
    INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
    VALUES ('00000000-0000-0000-0000-000000000000', 'system', 'refund_needs_review', v_pay.user_id,
            jsonb_build_object('inv_id', v_pay.inv_id, 'reason', 'entitlement_changed'));
    RETURN jsonb_build_object('profile_updated', false);
  END IF;

  UPDATE public.payments
     SET refund_request_id = p_request_id, refund_finalized_at = now(), refund_review_reason = NULL
   WHERE id = v_pay.id;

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
