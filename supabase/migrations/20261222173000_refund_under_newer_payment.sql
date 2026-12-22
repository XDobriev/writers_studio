-- Возврат платежа, после которого уже прошёл новый: из подписки уходит только период возвращённого.
-- Период нового платежа сохраняется. Дни, добавленные вне платежей после последнего платежа,
-- остаются; добавленные до нового платежа сдвигаются вместе с цепочкой и могут истечь раньше,
-- чем начинается его период, — тогда они не сохраняются. Мандат, заведённый новым платежом,
-- остаётся; мандат самого возвращаемого отключается, как при обычном возврате. Цепочка
-- pro_expires_before/after, for_expiry и pro_interval_before новых платежей пересчитывается, чтобы
-- их возврат в дальнейшем считался от состояния без возвращённого платежа. Незавершённый возврат,
-- относившийся к прежней дате, переносится на новую; запланированный переход на год тоже.
-- Если новый срок кончается не позже завтра и напоминание о нём не отправлялось, автопродление
-- останавливается.
--
-- Если восстановить цепочку нельзя (период возвращаемого платежа снят раньше или не записан),
-- профиль не меняется, а возврат уходит на ручную сверку — как прежде.
--
-- Права функции сохраняются: CREATE OR REPLACE.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/overlapping_refunds.sql,
-- npm run db:replay.
--
-- ROLLBACK: заново выполнить apply_refund из 20261130000200_preserve_newer_refund_entitlement.sql.

CREATE OR REPLACE FUNCTION public.apply_refund(p_payment_id uuid, p_request_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_pay        public.payments%ROWTYPE;
  v_prof       public.profiles%ROWTYPE;
  v_next       public.payments%ROWTYPE;
  v_new        timestamptz;
  v_plan       text;
  v_state      timestamptz;  -- срок без возвращаемого платежа
  v_prev_after timestamptz;  -- срок, каким он был после предыдущего платежа цепочки
  v_before     timestamptz;
  v_interval   text;         -- интервал оплаты, действовавший перед очередным платежом
  v_mandate    text;         -- мандат, который остаётся после возврата
BEGIN
  IF EXISTS (SELECT 1 FROM public.payments WHERE id = p_payment_id AND duplicate_reason IS NOT NULL) THEN
    RAISE EXCEPTION 'duplicate_payment_not_applicable' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_pay FROM public.payments
   WHERE id = p_payment_id AND refunded_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'refund_not_claimed' USING ERRCODE = 'P0002';
  END IF;

  -- Порядок блокировок тот же, что в claim_customer_refund: платежи, затем профиль.
  PERFORM 1 FROM public.payments newer
    WHERE newer.user_id = v_pay.user_id
      AND (newer.confirmed_at, newer.id) > (v_pay.confirmed_at, v_pay.id)
    ORDER BY newer.confirmed_at, newer.id
    FOR UPDATE;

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
    SELECT * INTO v_next FROM public.payments newer
     WHERE newer.user_id = v_pay.user_id
       AND (newer.confirmed_at, newer.id) > (v_pay.confirmed_at, v_pay.id)
       AND newer.duplicate_reason IS NULL AND newer.plan IN ('pro', 'pro_annual')
       AND (newer.refunded_at IS NULL OR newer.refund_finalized_at IS NULL)
     ORDER BY newer.confirmed_at, newer.id
     LIMIT 1;

    -- Вычитать можно, только если новый платёж продлевал срок, в котором этот период ещё был.
    IF v_prof.plan_expires_at IS NULL OR v_pay.pro_expires_after IS NULL
       OR v_next.pro_expires_before IS NULL OR v_next.pro_expires_before < v_pay.pro_expires_after
    THEN
      UPDATE public.payments
         SET refund_request_id = p_request_id, refund_finalized_at = now(),
             refund_review_reason = 'entitlement_changed'
       WHERE id = v_pay.id;
      INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
      VALUES ('00000000-0000-0000-0000-000000000000', 'system', 'refund_needs_review', v_pay.user_id,
              jsonb_build_object('inv_id', v_pay.inv_id, 'reason', 'entitlement_changed'));
      RETURN jsonb_build_object('profile_updated', false);
    END IF;

    -- Новые платежи проигрываются заново поверх состояния без возвращаемого. GREATEST
    -- пропускает NULL: прежнего срока могло не быть.
    v_state := GREATEST(v_pay.pro_expires_before, v_pay.confirmed_at);
    v_prev_after := v_pay.pro_expires_after;
    v_interval := v_pay.pro_interval_before;
    FOR v_next IN
      SELECT * FROM public.payments newer
       WHERE newer.user_id = v_pay.user_id
         AND (newer.confirmed_at, newer.id) > (v_pay.confirmed_at, v_pay.id)
         AND newer.duplicate_reason IS NULL AND newer.plan IN ('pro', 'pro_annual')
         AND (newer.refunded_at IS NULL OR newer.refund_finalized_at IS NULL)
       ORDER BY newer.confirmed_at, newer.id
    LOOP
      v_before := v_state + GREATEST(v_next.pro_expires_before - v_prev_after, interval '0');
      v_prev_after := COALESCE(v_next.pro_expires_after, v_prev_after);
      v_state := GREATEST(v_before, v_next.confirmed_at)
        + CASE WHEN v_next.plan = 'pro_annual' THEN interval '1 year' ELSE interval '1 month' END;
      UPDATE public.payments
         SET pro_expires_before = v_before,
             pro_expires_after = v_state,
             pro_interval_before = v_interval,
             for_expiry = CASE WHEN for_expiry IS NOT NULL THEN v_before END
       WHERE id = v_next.id;
      -- Как в activate_payment: месячное списание по мандату интервал не меняет.
      v_interval := CASE
        WHEN v_next.plan = 'pro_annual' THEN 'annual'
        WHEN v_next.source = 'checkout' THEN 'monthly'
        ELSE v_interval
      END;
    END LOOP;
    -- Возврат никогда не удлиняет подписку.
    v_new := LEAST(v_state + GREATEST(v_prof.plan_expires_at - v_prev_after, interval '0'),
                   v_prof.plan_expires_at);

    UPDATE public.payments
       SET refund_request_id = p_request_id, refund_finalized_at = now(), refund_review_reason = NULL
     WHERE id = v_pay.id;
    UPDATE public.payments
       SET refund_claimed_expiry = v_new,
           refund_claimed_mandate = NULLIF(refund_claimed_mandate, v_pay.inv_id)
     WHERE user_id = v_pay.user_id AND refunded_at IS NOT NULL AND refund_finalized_at IS NULL
       AND refund_claimed_expiry = v_prof.plan_expires_at;
    -- billing-scheduler списывает в день окончания срока и позже, а напоминает только заранее
    -- и может сегодня уже отработать: если новый срок кончается не позже завтра и напоминание
    -- об этой дате не отправлялось, автопродление останавливается.
    -- Запланированный переход на год переезжает на новую дату, иначе его снял бы триггер.
    v_mandate := NULLIF(v_prof.recurring_inv_id, v_pay.inv_id);
    UPDATE public.profiles
       SET plan_expires_at = v_new,
           recurring_inv_id = v_mandate,
           cancel_at_period_end = cancel_at_period_end OR (v_mandate IS NOT NULL
             AND (v_new AT TIME ZONE 'Europe/Moscow')::date <= (now() AT TIME ZONE 'Europe/Moscow')::date + 1
             AND renewal_reminder_sent_for IS DISTINCT FROM v_new),
           annual_renewal_at = CASE WHEN annual_renewal_at = v_prof.plan_expires_at THEN v_new ELSE annual_renewal_at END
     WHERE user_id = v_pay.user_id;

    INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
    VALUES ('00000000-0000-0000-0000-000000000000', 'system', 'refund_processed', v_pay.user_id,
            jsonb_build_object('inv_id', v_pay.inv_id, 'amount', v_pay.amount, 'plan', v_pay.plan,
                               'request_id', p_request_id, 'new_plan', 'pro', 'new_expires_at', v_new,
                               'newer_payment_kept', true));
    -- Без ключа plan: клиент по нему сбрасывает автопродление, а здесь мандат может остаться.
    RETURN jsonb_build_object('profile_updated', true, 'plan_expires_at', v_new);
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
