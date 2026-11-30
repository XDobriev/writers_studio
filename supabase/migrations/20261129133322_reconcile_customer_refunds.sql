-- Older refund rows already applied the profile update when recording the provider request.
UPDATE public.payments SET refund_finalized_at = refunded_at
 WHERE refund_request_id IS NOT NULL AND refund_review_reason IS NULL AND duplicate_reason IS NULL;

CREATE FUNCTION public.claim_customer_refund(p_user_id uuid, p_payment_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_payment public.payments%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO v_payment FROM public.payments
   WHERE id = p_payment_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_payment.confirmed_at IS NULL OR v_payment.duplicate_reason IS NOT NULL THEN
    RETURN 'refund_not_eligible';
  END IF;
  IF v_payment.refunded_at IS NOT NULL THEN RETURN 'existing'; END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE user_id = p_user_id FOR UPDATE;
  IF v_profile.plan = 'lifetime' OR v_payment.plan = 'lifetime' THEN RETURN 'lifetime_non_refundable'; END IF;
  IF v_payment.plan NOT IN ('pro', 'pro_annual')
    OR v_payment.confirmed_at < now() - interval '336 hours'
  THEN
    RETURN 'refund_not_eligible';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.payments pay
     WHERE pay.user_id = p_user_id AND pay.duplicate_reason IS NULL AND (
       (pay.refunded_at IS NOT NULL AND pay.refund_finalized_at IS NULL
        AND pay.refund_claimed_expiry IS NOT DISTINCT FROM v_profile.plan_expires_at
        AND pay.refund_claimed_mandate IS NOT DISTINCT FROM v_profile.recurring_inv_id)
       OR (pay.refunded_at IS NULL AND pay.plan IN ('pro', 'pro_annual')
           AND (pay.confirmed_at, pay.id) > (v_payment.confirmed_at, v_payment.id))
     )
  ) THEN
    RETURN 'refund_payment_changed';
  END IF;

  UPDATE public.payments
     SET refunded_at = clock_timestamp(), refund_claimed_expiry = v_profile.plan_expires_at,
         refund_claimed_mandate = v_profile.recurring_inv_id
   WHERE id = p_payment_id;
  RETURN 'claimed';
END;
$$;

CREATE FUNCTION public.get_pending_customer_refunds()
RETURNS TABLE (id uuid, user_id uuid, inv_id text, refunded_at timestamptz, refund_request_id text,
  refund_claimed_expiry timestamptz, refund_claimed_mandate text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT pay.id, pay.user_id, pay.inv_id, pay.refunded_at, pay.refund_request_id,
         pay.refund_claimed_expiry, pay.refund_claimed_mandate
    FROM public.payments pay
   WHERE pay.user_id IS NOT NULL AND pay.refunded_at IS NOT NULL AND pay.refund_finalized_at IS NULL
     AND pay.duplicate_reason IS NULL AND pay.refund_review_reason IS NULL
     AND (pay.refund_request_id IS NOT NULL OR pay.refunded_at < now() - interval '5 minutes')
   ORDER BY pay.refund_checked_at ASC NULLS FIRST, pay.refunded_at, pay.id
   LIMIT 12;
$$;

REVOKE ALL ON FUNCTION public.claim_customer_refund(uuid, uuid), public.get_pending_customer_refunds()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_customer_refund(uuid, uuid), public.get_pending_customer_refunds()
  TO service_role;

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
       AND newer.duplicate_reason IS NULL AND newer.refunded_at IS NULL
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
