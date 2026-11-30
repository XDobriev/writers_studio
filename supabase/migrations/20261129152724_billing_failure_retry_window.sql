-- A confirmed decline starts the existing retry cooldown once per billing period.
-- Keep the next automatic attempt from blocking checkout while the user can pay manually.
CREATE OR REPLACE FUNCTION public.claim_billing_failure_notice(p_user_id uuid, p_expiry timestamptz)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.profiles
     SET billing_failure_notified_for = plan_expires_at,
         last_billed_at = GREATEST(last_billed_at, now())
   WHERE user_id = p_user_id
     AND plan = 'pro'
     AND plan_expires_at = p_expiry
     AND billing_failure_notified_for IS DISTINCT FROM plan_expires_at;
  RETURN FOUND;
END;
$$;
