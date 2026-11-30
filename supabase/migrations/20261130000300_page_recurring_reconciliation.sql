-- Claim one page per call. The same run skips rows it has already checked,
-- including invoices that still require a later reconciliation.
CREATE FUNCTION public.claim_recurring_reconciliation_page(p_run_started_at timestamptz)
RETURNS TABLE (
  inv_id text, user_id uuid, plan text, amount numeric, plan_expires_at timestamptz,
  email text, billing_email text, can_retry boolean
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  WITH page AS (
    SELECT pay.id, pay.inv_id, pay.user_id, pay.plan, pay.amount, p.plan_expires_at,
           u.email::text AS email, p.billing_email,
           p.plan = 'pro' AND NOT p.cancel_at_period_end AND p.recurring_inv_id IS NOT NULL
             AND COALESCE(pay.for_expiry = p.plan_expires_at, pay.for_expiry IS NULL)
             AND (u.banned_until IS NULL OR u.banned_until <= now()) AS can_retry
      FROM public.payments pay
      JOIN public.profiles p ON p.user_id = pay.user_id
      JOIN auth.users u ON u.id = pay.user_id
     WHERE pay.source = 'recurring' AND pay.confirmed_at IS NULL AND pay.retry_safe_at IS NULL
       AND (pay.recurring_checked_at IS NULL OR pay.recurring_checked_at < p_run_started_at)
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
     LIMIT 6
     FOR UPDATE OF pay SKIP LOCKED
  ), claimed AS (
    UPDATE public.payments pay
       SET recurring_checked_at = GREATEST(clock_timestamp(), p_run_started_at)
      FROM page WHERE pay.id = page.id
    RETURNING pay.id
  )
  SELECT page.inv_id, page.user_id, page.plan, page.amount, page.plan_expires_at,
         page.email, page.billing_email, page.can_retry
    FROM page JOIN claimed USING (id);
$$;

REVOKE ALL ON FUNCTION public.claim_recurring_reconciliation_page(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_recurring_reconciliation_page(timestamptz) TO service_role;
