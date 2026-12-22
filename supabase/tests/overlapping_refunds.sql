-- Возврат более раннего платежа, когда после него прошёл новый: уходит только период возвращённого,
-- период и мандат нового сохраняются, а расчёты следующего возврата остаются верными.
BEGIN;

-- Новый платёж подтверждён, пока возврат прежнего обрабатывается. Возврат нового отменён провайдером.
DO $$
DECLARE
  who uuid := 'a1000000-0000-4000-8000-000000000003';
  payment_a uuid;
  payment_b uuid;
  outcome jsonb;
  prof profiles%ROWTYPE;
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
  IF claim_customer_refund(who, payment_b) IS DISTINCT FROM 'claimed' THEN
    RAISE EXCEPTION 'could not claim second refund';
  END IF;
  UPDATE payments SET refund_request_id = 'refund-b' WHERE id = payment_b;

  outcome := apply_refund(payment_a, 'refund-a');
  SELECT * INTO prof FROM profiles WHERE user_id = who;
  IF outcome->>'profile_updated' IS DISTINCT FROM 'true' OR outcome ? 'plan' THEN
    RAISE EXCEPTION 'unexpected outcome: %', outcome;
  END IF;
  IF prof.plan IS DISTINCT FROM 'pro' OR prof.plan_expires_at IS DISTINCT FROM now() + interval '1 month'
     OR prof.recurring_inv_id IS DISTINCT FROM '99000012' OR prof.cancel_at_period_end THEN
    RAISE EXCEPTION 'only the newer period and its mandate must remain: %', row_to_json(prof);
  END IF;
  IF (SELECT refund_review_reason FROM payments WHERE id = payment_a) IS NOT NULL THEN
    RAISE EXCEPTION 'an applied refund was flagged for review';
  END IF;
  -- Незавершённый возврат нового платежа по-прежнему относится к текущей подписке.
  IF (SELECT refund_claimed_expiry FROM payments WHERE id = payment_b) IS DISTINCT FROM prof.plan_expires_at THEN
    RAISE EXCEPTION 'the pending refund no longer matches the subscription';
  END IF;

  -- Повторное применение ничего не меняет.
  PERFORM apply_refund(payment_a, 'refund-a');
  IF (SELECT plan_expires_at FROM profiles WHERE user_id = who) IS DISTINCT FROM prof.plan_expires_at THEN
    RAISE EXCEPTION 'repeated apply changed the subscription';
  END IF;

  -- Cancellation by the provider releases the second refund claim.
  UPDATE payments SET refunded_at = NULL, refund_request_id = NULL
    WHERE id = payment_b AND refund_request_id = 'refund-b' AND refund_finalized_at IS NULL;
  IF NOT EXISTS (
    SELECT 1 FROM profiles WHERE user_id = who AND plan_expires_at = prof.plan_expires_at
      AND recurring_inv_id = '99000012' AND NOT cancel_at_period_end
  ) THEN
    RAISE EXCEPTION 'the newer payment lost its active mandate';
  END IF;
END;
$$;

-- Оба платежа возвращены по очереди: сначала ранний, затем поздний. Оплаченного не остаётся.
DO $$
DECLARE
  who uuid := 'a1000000-0000-4000-8000-000000000004';
  payment_a uuid;
  payment_b uuid;
BEGIN
  INSERT INTO auth.users(id, email) VALUES (who, 'both-refunds-year@example.test');
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000021', 'checkout', 'pro_annual', 3490, false) RETURNING id INTO payment_a;
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000022', 'checkout', 'pro', 399, false) RETURNING id INTO payment_b;
  PERFORM activate_payment('99000021', who, 'pro_annual', 3490, false);
  UPDATE payments SET confirmed_at = now() - interval '1 day' WHERE id = payment_a;
  PERFORM claim_customer_refund(who, payment_a);
  PERFORM activate_payment('99000022', who, 'pro', 399, false);
  PERFORM apply_refund(payment_a, 'refund-year');

  IF (SELECT plan_expires_at FROM profiles WHERE user_id = who) IS DISTINCT FROM now() + interval '1 month' THEN
    RAISE EXCEPTION 'the refunded year stayed in the subscription';
  END IF;
  IF claim_customer_refund(who, payment_b) IS DISTINCT FROM 'claimed' THEN
    RAISE EXCEPTION 'could not claim the remaining payment';
  END IF;
  PERFORM apply_refund(payment_b, 'refund-month');
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE user_id = who AND plan = 'free' AND plan_expires_at IS NULL) THEN
    RAISE EXCEPTION 'access remained after every payment was refunded: %',
      (SELECT row_to_json(p) FROM profiles p WHERE user_id = who);
  END IF;
END;
$$;

-- Продление срока вне платежей (поддержка) при возврате раннего платежа сохраняется.
DO $$
DECLARE
  who uuid := 'a1000000-0000-4000-8000-000000000005';
  payment_a uuid;
BEGIN
  INSERT INTO auth.users(id, email) VALUES (who, 'refund-keeps-gift@example.test');
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000031', 'checkout', 'pro', 399, false) RETURNING id INTO payment_a;
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000032', 'checkout', 'pro', 399, false);
  PERFORM activate_payment('99000031', who, 'pro', 399, false);
  UPDATE payments SET confirmed_at = now() - interval '1 day' WHERE id = payment_a;
  UPDATE profiles SET plan_expires_at = plan_expires_at + interval '7 days' WHERE user_id = who;
  PERFORM claim_customer_refund(who, payment_a);
  PERFORM activate_payment('99000032', who, 'pro', 399, false);
  UPDATE profiles SET plan_expires_at = plan_expires_at + interval '3 days' WHERE user_id = who;
  PERFORM apply_refund(payment_a, 'refund-gift');

  IF (SELECT plan_expires_at FROM profiles WHERE user_id = who)
       IS DISTINCT FROM now() - interval '1 day' + interval '7 days' + interval '1 month' + interval '3 days' THEN
    RAISE EXCEPTION 'granted days were lost or the refunded period stayed: %',
      (SELECT plan_expires_at FROM profiles WHERE user_id = who);
  END IF;
END;
$$;

-- Списание по мандату возвращаемого платежа: оплаченный им период остаётся, сам мандат отключается.
DO $$
DECLARE
  who uuid := 'a1000000-0000-4000-8000-000000000007';
  payment_a uuid;
BEGIN
  INSERT INTO auth.users(id, email) VALUES (who, 'refund-parent-of-renewal@example.test');
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000051', 'checkout', 'pro', 399, true) RETURNING id INTO payment_a;
  PERFORM activate_payment('99000051', who, 'pro', 399, false);
  UPDATE payments SET confirmed_at = now() - interval '1 day' WHERE id = payment_a;
  INSERT INTO payments(user_id, inv_id, source, plan, amount, for_expiry)
    SELECT who, '99000052', 'recurring', 'pro', 399, plan_expires_at FROM profiles WHERE user_id = who;
  PERFORM claim_customer_refund(who, payment_a);
  PERFORM activate_payment('99000052', who, 'pro', 399, false);
  PERFORM apply_refund(payment_a, 'refund-parent');

  IF NOT EXISTS (
    SELECT 1 FROM profiles WHERE user_id = who AND plan = 'pro'
      AND plan_expires_at = now() + interval '1 month' AND recurring_inv_id IS NULL
  ) THEN
    RAISE EXCEPTION 'unexpected state after refunding the parent payment: %',
      (SELECT row_to_json(p) FROM profiles p WHERE user_id = who);
  END IF;
  IF (SELECT duplicate_reason FROM payments WHERE inv_id = '99000052') IS NOT NULL THEN
    RAISE EXCEPTION 'the renewal charge was not applied';
  END IF;
END;
$$;

-- Период раннего платежа уже снят до новой оплаты: вычитать нечего, возврат уходит на сверку.
DO $$
DECLARE
  who uuid := 'a1000000-0000-4000-8000-000000000006';
  payment_a uuid;
  expiry timestamptz;
  outcome jsonb;
BEGIN
  INSERT INTO auth.users(id, email) VALUES (who, 'refund-needs-review@example.test');
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000041', 'checkout', 'pro', 399, false) RETURNING id INTO payment_a;
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000042', 'checkout', 'pro', 399, false);
  PERFORM activate_payment('99000041', who, 'pro', 399, false);
  UPDATE payments SET confirmed_at = now() - interval '1 day' WHERE id = payment_a;
  PERFORM claim_customer_refund(who, payment_a);
  UPDATE profiles SET plan = 'free', plan_expires_at = NULL WHERE user_id = who;
  PERFORM activate_payment('99000042', who, 'pro', 399, false);
  SELECT plan_expires_at INTO expiry FROM profiles WHERE user_id = who;
  outcome := apply_refund(payment_a, 'refund-review');

  IF outcome->>'profile_updated' IS DISTINCT FROM 'false'
     OR (SELECT plan_expires_at FROM profiles WHERE user_id = who) IS DISTINCT FROM expiry
     OR (SELECT refund_review_reason FROM payments WHERE id = payment_a) IS DISTINCT FROM 'entitlement_changed' THEN
    RAISE EXCEPTION 'an independent newer period was reduced: %', outcome;
  END IF;
END;
$$;

ROLLBACK;
