-- PostgREST computed field for the signed-in reader's profile.
-- Payment RLS applies to this lookup when it is used through the Data API.
CREATE FUNCTION public.renewal_pending(public.profiles)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE($1.plan = 'pro' AND $1.recurring_inv_id IS NOT NULL AND $1.plan_expires_at IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.payments pay
       WHERE pay.user_id = $1.user_id AND pay.source = 'recurring'
         AND pay.confirmed_at IS NULL AND pay.retry_safe_at IS NULL
         AND (pay.for_expiry = $1.plan_expires_at OR (
           pay.for_expiry IS NULL AND $1.last_billed_expiry = $1.plan_expires_at
           AND pay.paid_at >= $1.plan_expires_at - interval '1 day'
         ))
    ), false);
$$;

REVOKE ALL ON FUNCTION public.renewal_pending(public.profiles) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.renewal_pending(public.profiles) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_paid(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE((
    SELECT p.plan = 'lifetime'
        OR (p.plan = 'pro' AND (p.plan_expires_at IS NULL OR p.plan_expires_at > now()
          OR (NOT p.cancel_at_period_end AND public.renewal_pending(p))))
        OR (p.trial_ends_at IS NOT NULL AND p.trial_ends_at > now())
      FROM public.profiles p
     WHERE p.user_id = p_user_id
  ), false);
$$;

REVOKE ALL ON FUNCTION public.is_paid(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_paid(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.start_pro_trial()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  c_system constant uuid := '00000000-0000-0000-0000-000000000000';
  v_uid    uuid := auth.uid();
  v_prof   public.profiles%ROWTYPE;
  v_now    timestamptz := now();
  v_ends   timestamptz := v_now + interval '7 days';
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

  UPDATE public.profiles
     SET trial_started_at = v_now,
         trial_ends_at    = v_ends,
         trial_used       = true
   WHERE user_id = v_uid;

  INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
  VALUES (c_system, 'system', 'trial_started', v_uid,
          jsonb_build_object('trial_started_at', v_now, 'trial_ends_at', v_ends));

  RETURN jsonb_build_object(
    'trial_started_at', v_now,
    'trial_ends_at', v_ends,
    'trial_used', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.start_pro_trial() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_pro_trial() TO authenticated, service_role;

-- A manual checkout can replace a scheduled year after a definitive failure of the latest attempt.
CREATE FUNCTION public.release_declined_annual_renewal(p_user_id uuid, p_expected_expiry timestamptz)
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
         AND pay.for_expiry = v_profile.plan_expires_at AND pay.paid_at >= v_profile.last_billed_at
         AND pay.retry_safe_at IS NOT NULL AND pay.confirmed_at IS NULL
    )
  THEN
    RETURN false;
  END IF;

  UPDATE public.profiles SET cancel_at_period_end = true WHERE user_id = p_user_id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.release_declined_annual_renewal(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_declined_annual_renewal(uuid, timestamptz) TO service_role;
