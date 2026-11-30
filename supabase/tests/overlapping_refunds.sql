BEGIN;

DO $$
DECLARE
  who uuid := 'a1000000-0000-4000-8000-000000000003';
  payment_a uuid;
  payment_b uuid;
  expiry_b timestamptz;
  outcome jsonb;
BEGIN
  INSERT INTO auth.users(id, email) VALUES (who, 'overlapping-refunds@example.test');
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000011', 'checkout', 'pro', 399, true) RETURNING id INTO payment_a;
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000012', 'checkout', 'pro', 399, true) RETURNING id INTO payment_b;
  PERFORM activate_payment('99000011', who, 'pro', 399, false);
  UPDATE payments SET confirmed_at = now() - interval '1 day' WHERE id = payment_a;
  IF claim_customer_refund(who, payment_a) IS DISTINCT FROM 'claimed' THEN
    RAISE EXCEPTION 'could not claim first refund';
  END IF;

  -- A checkout created before the refund completes with a new mandate.
  PERFORM activate_payment('99000012', who, 'pro', 399, false);
  SELECT plan_expires_at INTO expiry_b FROM profiles WHERE user_id = who;
  IF claim_customer_refund(who, payment_b) IS DISTINCT FROM 'claimed' THEN
    RAISE EXCEPTION 'could not claim second refund';
  END IF;
  UPDATE payments SET refund_request_id = 'refund-b' WHERE id = payment_b;
  outcome := apply_refund(payment_a, 'refund-a');
  IF outcome->>'profile_updated' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'older refund updated the newer subscription: %', outcome;
  END IF;

  -- Cancellation by the provider releases the second refund claim.
  UPDATE payments SET refunded_at = NULL, refund_request_id = NULL
    WHERE id = payment_b AND refund_request_id = 'refund-b' AND refund_finalized_at IS NULL;
  IF NOT EXISTS (
    SELECT 1 FROM profiles WHERE user_id = who AND plan_expires_at = expiry_b
      AND recurring_inv_id = '99000012' AND NOT cancel_at_period_end
  ) THEN
    RAISE EXCEPTION 'the newer payment lost its active mandate';
  END IF;
END;
$$;

ROLLBACK;
