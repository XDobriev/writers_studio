-- Only affirmative evidence that an attempt did not collect money makes a retry safe.
ALTER TABLE public.payments
  ADD COLUMN retry_safe_at timestamptz,
  ADD COLUMN recurring_checked_at timestamptz;

CREATE FUNCTION public.get_recurring_reconciliation_due()
RETURNS TABLE (
  inv_id text, user_id uuid, plan text, amount numeric, plan_expires_at timestamptz,
  email text, billing_email text, can_retry boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT pay.inv_id, pay.user_id, pay.plan, pay.amount, p.plan_expires_at,
         u.email::text, p.billing_email,
         p.plan = 'pro' AND NOT p.cancel_at_period_end AND p.recurring_inv_id IS NOT NULL
           AND COALESCE(pay.for_expiry = p.plan_expires_at, pay.for_expiry IS NULL)
           AND (u.banned_until IS NULL OR u.banned_until <= now())
    FROM public.payments pay
    JOIN public.profiles p ON p.user_id = pay.user_id
    JOIN auth.users u ON u.id = pay.user_id
   WHERE pay.source = 'recurring' AND pay.confirmed_at IS NULL AND pay.retry_safe_at IS NULL
     AND (
       pay.for_expiry IS NOT NULL OR (
         p.plan = 'pro' AND p.last_billed_expiry = p.plan_expires_at
         AND pay.paid_at >= p.plan_expires_at - interval '1 day'
       )
     )
     AND (CASE WHEN pay.for_expiry IS NULL OR pay.for_expiry = p.plan_expires_at
          THEN COALESCE(p.last_billed_at, pay.paid_at) ELSE pay.paid_at END) < now() - interval '20 hours'
   ORDER BY pay.recurring_checked_at ASC NULLS FIRST,
            (pay.for_expiry = p.plan_expires_at) DESC NULLS LAST, pay.paid_at, pay.id
   LIMIT 24;
$$;

REVOKE ALL ON FUNCTION public.get_recurring_reconciliation_due() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_recurring_reconciliation_due() TO service_role;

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
  pending_inv_id     text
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
         p.plan_interval,
         (p.last_billed_expiry IS NOT DISTINCT FROM p.plan_expires_at) AS is_retry,
         p.billing_attempts,
         (SELECT pay.inv_id FROM public.payments pay
           WHERE pay.user_id = p.user_id AND pay.source = 'recurring'
             AND pay.confirmed_at IS NULL AND pay.retry_safe_at IS NULL
             AND (pay.for_expiry = p.plan_expires_at OR (
               pay.for_expiry IS NULL AND p.last_billed_expiry = p.plan_expires_at
               AND pay.paid_at >= p.plan_expires_at - interval '1 day'
             ))
           ORDER BY pay.paid_at DESC, pay.id DESC LIMIT 1) AS pending_inv_id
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

DROP FUNCTION public.downgrade_expired_subscriptions(interval);
CREATE FUNCTION public.downgrade_expired_subscriptions(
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

REVOKE ALL ON FUNCTION public.downgrade_expired_subscriptions(interval, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.downgrade_expired_subscriptions(interval, integer) TO service_role;
