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

-- Пересчитанный срок уже прошёл: мандат нового платежа остаётся, но без обычного уведомления
-- списания не будет — автопродление останавливается в конце периода.
DO $$
DECLARE
  who uuid := 'a1000000-0000-4000-8000-000000000008';
  payment_a uuid;
BEGIN
  INSERT INTO auth.users(id, email) VALUES (who, 'refund-past-expiry@example.test');
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000061', 'checkout', 'pro', 399, true) RETURNING id INTO payment_a;
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000062', 'checkout', 'pro', 399, true);
  PERFORM activate_payment('99000061', who, 'pro', 399, false);
  UPDATE payments SET confirmed_at = now() - interval '1 day' WHERE id = payment_a;
  PERFORM claim_customer_refund(who, payment_a);
  PERFORM activate_payment('99000062', who, 'pro', 399, false);
  -- Возврат обрабатывался 45 дней.
  UPDATE payments SET confirmed_at = confirmed_at - interval '45 days',
      pro_expires_before = pro_expires_before - interval '45 days',
      pro_expires_after = pro_expires_after - interval '45 days',
      refund_claimed_expiry = refund_claimed_expiry - interval '45 days'
    WHERE user_id = who;
  UPDATE profiles SET plan_expires_at = plan_expires_at - interval '45 days' WHERE user_id = who;
  PERFORM apply_refund(payment_a, 'refund-past');

  IF NOT EXISTS (
    SELECT 1 FROM profiles WHERE user_id = who AND plan = 'pro' AND plan_expires_at < now()
      AND recurring_inv_id = '99000062' AND cancel_at_period_end
  ) THEN
    RAISE EXCEPTION 'an expired period must not be charged without notice: %',
      (SELECT row_to_json(p) FROM profiles p WHERE user_id = who);
  END IF;
END;
$$;

-- Новый срок кончается сегодня или завтра и напоминание о нём не отправлялось: списания нет.
-- Если напоминание об этой дате уже ушло или до неё ещё есть время, автопродление остаётся.
DO $$
DECLARE
  c record;
  who uuid;
  payment_a uuid;
  expiry timestamptz;
  stopped boolean;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    (1, 0, false, true), (2, 1, false, true), (3, 0, true, false), (4, 1, true, false), (5, 2, false, false)
  ) AS v(n, days, reminded, expected)
  LOOP
    who := ('a1000000-0000-4000-8000-0000000001' || lpad(c.n::text, 2, '0'))::uuid;
    INSERT INTO auth.users(id, email) VALUES (who, 'refund-near-expiry-' || c.n || '@example.test');
    INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
      VALUES (who, '990001' || c.n || '1', 'checkout', 'pro', 399, true) RETURNING id INTO payment_a;
    INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
      VALUES (who, '990001' || c.n || '2', 'checkout', 'pro', 399, true);
    PERFORM activate_payment('990001' || c.n || '1', who, 'pro', 399, false);
    UPDATE payments SET confirmed_at = now() - interval '1 day' WHERE id = payment_a;
    PERFORM claim_customer_refund(who, payment_a);
    PERFORM activate_payment('990001' || c.n || '2', who, 'pro', 399, false);
    -- Конец нужного дня по Москве. Возврат не удлиняет срок, поэтому дата не меняется.
    expiry := (date_trunc('day', now() AT TIME ZONE 'Europe/Moscow')
               + make_interval(days => c.days + 1) - interval '1 second') AT TIME ZONE 'Europe/Moscow';
    UPDATE profiles
       SET plan_expires_at = expiry, renewal_reminder_sent_for = CASE WHEN c.reminded THEN expiry END
     WHERE user_id = who;
    PERFORM apply_refund(payment_a, 'refund-near-' || c.n);

    SELECT cancel_at_period_end INTO stopped FROM profiles
     WHERE user_id = who AND plan_expires_at = expiry AND recurring_inv_id = '990001' || c.n || '2';
    IF stopped IS DISTINCT FROM c.expected THEN
      RAISE EXCEPTION 'expiry in % day(s), reminded %: renewal stopped = %', c.days, c.reminded, stopped;
    END IF;
  END LOOP;
END;
$$;

-- Запланированный переход на годовую оплату переезжает вместе с датой продления.
DO $$
DECLARE
  who uuid := 'a1000000-0000-4000-8000-000000000009';
  payment_a uuid;
BEGIN
  INSERT INTO auth.users(id, email) VALUES (who, 'refund-keeps-switch@example.test');
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000071', 'checkout', 'pro', 399, true) RETURNING id INTO payment_a;
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000072', 'checkout', 'pro', 399, true);
  PERFORM activate_payment('99000071', who, 'pro', 399, false);
  UPDATE payments SET confirmed_at = now() - interval '1 day' WHERE id = payment_a;
  PERFORM claim_customer_refund(who, payment_a);
  PERFORM activate_payment('99000072', who, 'pro', 399, false);
  PERFORM schedule_annual_pro_renewal(who, (SELECT plan_expires_at FROM profiles WHERE user_id = who),
    3490, false, 'test', 'consent', '127.0.0.1', 'test');
  IF (SELECT annual_renewal_at FROM profiles WHERE user_id = who) IS NULL THEN
    RAISE EXCEPTION 'could not schedule the annual renewal';
  END IF;
  PERFORM apply_refund(payment_a, 'refund-switch');

  IF NOT EXISTS (
    SELECT 1 FROM profiles WHERE user_id = who AND plan_expires_at = now() + interval '1 month'
      AND annual_renewal_at = plan_expires_at AND annual_renewal_amount = 3490
  ) THEN
    RAISE EXCEPTION 'the scheduled annual renewal was dropped: %',
      (SELECT row_to_json(p) FROM profiles p WHERE user_id = who);
  END IF;
END;
$$;

-- Возврат нового платежа после возврата раннего восстанавливает интервал, бывший до них обоих.
DO $$
DECLARE
  who uuid := 'a1000000-0000-4000-8000-000000000010';
  payment_z uuid;
  payment_a uuid;
  payment_b uuid;
BEGIN
  INSERT INTO auth.users(id, email) VALUES (who, 'refund-interval@example.test');
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000081', 'checkout', 'pro', 399, true) RETURNING id INTO payment_z;
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000082', 'checkout', 'pro_annual', 3490, true) RETURNING id INTO payment_a;
  INSERT INTO payments(user_id, inv_id, source, plan, amount, recurring)
    VALUES (who, '99000083', 'checkout', 'pro', 399, true) RETURNING id INTO payment_b;
  PERFORM activate_payment('99000081', who, 'pro', 399, false);
  UPDATE payments SET confirmed_at = now() - interval '2 days' WHERE id = payment_z;
  PERFORM activate_payment('99000082', who, 'pro_annual', 3490, false);
  UPDATE payments SET confirmed_at = now() - interval '1 day' WHERE id = payment_a;
  PERFORM claim_customer_refund(who, payment_a);
  PERFORM activate_payment('99000083', who, 'pro', 399, false);
  PERFORM apply_refund(payment_a, 'refund-year-first');
  PERFORM claim_customer_refund(who, payment_b);
  PERFORM apply_refund(payment_b, 'refund-month-second');

  IF NOT EXISTS (
    SELECT 1 FROM profiles WHERE user_id = who AND plan = 'pro' AND plan_interval = 'monthly'
      AND plan_expires_at = now() + interval '1 month'
  ) THEN
    RAISE EXCEPTION 'the interval of a refunded payment remained: %',
      (SELECT row_to_json(p) FROM profiles p WHERE user_id = who);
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
