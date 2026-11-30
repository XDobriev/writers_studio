BEGIN;

DO $$
DECLARE
  who uuid := 'a1000000-0000-4000-8000-000000000001';
  expiry timestamptz := date_trunc('second', now() - interval '1 hour');
  outcome jsonb;
BEGIN
  INSERT INTO auth.users(id, email) VALUES (who, 'annual-recovery@example.test');
  UPDATE profiles SET plan = 'pro', recurring_inv_id = '99000001', plan_expires_at = expiry,
    last_billed_expiry = expiry, last_billed_at = now() - interval '1 day', billing_attempts = 1
    WHERE user_id = who;
  UPDATE profiles SET annual_renewal_at = expiry, annual_renewal_amount = 3490 WHERE user_id = who;
  INSERT INTO payments(user_id, inv_id, source, plan, amount, for_expiry, paid_at)
    VALUES (who, '99000002', 'recurring', 'pro_annual', 3490, expiry, now() - interval '1 day');
  IF can_recover_declined_annual_renewal(who, expiry) THEN
    RAISE EXCEPTION 'unresolved recurring charge allowed a replacement';
  END IF;
  IF NOT claim_billing_failure_notice(who, expiry) THEN
    RAISE EXCEPTION 'test fixture could not claim a failure notice';
  END IF;
  PERFORM mark_recurring_retry_safe('99000002');
  IF NOT can_recover_declined_annual_renewal(who, expiry) THEN
    RAISE EXCEPTION 'confirmed decline no longer permits recovery after the failure notice';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM profiles WHERE user_id = who AND NOT cancel_at_period_end
      AND annual_renewal_at = expiry AND recurring_inv_id = '99000001'
  ) THEN
    RAISE EXCEPTION 'opening and abandoning checkout canceled the existing annual renewal';
  END IF;

  INSERT INTO payments(user_id, inv_id, source, plan, amount, for_expiry, recurring)
    VALUES (who, '99000003', 'checkout', 'pro_annual', 3490, expiry, true);
  outcome := activate_payment('99000003', who, 'pro_annual', 3490, false);
  IF outcome->>'status' IS DISTINCT FROM 'activated'
    OR NOT EXISTS (SELECT 1 FROM profiles WHERE user_id = who AND recurring_inv_id = '99000003'
        AND plan_interval = 'annual' AND plan_expires_at > now()) THEN
    RAISE EXCEPTION 'confirmed replacement did not install the new mandate: %', outcome;
  END IF;
  outcome := activate_payment('99000002', who, 'pro_annual', 3490, false);
  IF outcome->>'status' IS DISTINCT FROM 'duplicate_period' THEN
    RAISE EXCEPTION 'late confirmation of the replaced charge was not marked for duplicate refund: %', outcome;
  END IF;
END;
$$;

DO $$
DECLARE
  who uuid := 'a1000000-0000-4000-8000-000000000002';
  expiry timestamptz := date_trunc('second', now() - interval '1 hour');
  old_expiry timestamptz;
  outcome jsonb;
BEGIN
  INSERT INTO auth.users(id, email) VALUES (who, 'annual-late-payment@example.test');
  UPDATE profiles SET plan = 'pro', recurring_inv_id = '99000004', plan_expires_at = expiry,
    last_billed_expiry = expiry, last_billed_at = now() - interval '1 day', billing_attempts = 1
    WHERE user_id = who;
  UPDATE profiles SET annual_renewal_at = expiry, annual_renewal_amount = 3490 WHERE user_id = who;
  INSERT INTO payments(user_id, inv_id, source, plan, amount, for_expiry, paid_at, retry_safe_at)
    VALUES (who, '99000005', 'recurring', 'pro_annual', 3490, expiry, now() - interval '1 day', now());
  INSERT INTO payments(user_id, inv_id, source, plan, amount, for_expiry, recurring)
    VALUES (who, '99000006', 'checkout', 'pro_annual', 3490, expiry, true);

  outcome := activate_payment('99000005', who, 'pro_annual', 3490, false);
  IF outcome->>'status' IS DISTINCT FROM 'activated' THEN
    RAISE EXCEPTION 'existing recurring payment did not renew: %', outcome;
  END IF;
  SELECT plan_expires_at INTO old_expiry FROM profiles WHERE user_id = who;
  outcome := activate_payment('99000006', who, 'pro_annual', 3490, false);
  IF outcome->>'status' IS DISTINCT FROM 'duplicate_period'
    OR NOT EXISTS (SELECT 1 FROM profiles WHERE user_id = who AND plan_expires_at = old_expiry
        AND recurring_inv_id = '99000004') THEN
    RAISE EXCEPTION 'replacement after confirmed renewal extended the plan again: %', outcome;
  END IF;
  outcome := activate_payment('99000007', who, 'lifetime', 8990, false);
  IF outcome->>'status' IS DISTINCT FROM 'activated'
    OR NOT EXISTS (SELECT 1 FROM profiles WHERE user_id = who AND plan = 'lifetime'
        AND recurring_inv_id IS NULL) THEN
    RAISE EXCEPTION 'successful annual renewal incorrectly prevented a Lifetime upgrade: %', outcome;
  END IF;
END;
$$;

ROLLBACK;
