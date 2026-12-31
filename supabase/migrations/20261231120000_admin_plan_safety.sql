-- Ручная смена плана и подарочные дни в админке (L-44, L-45, D-31). Права и подписи функций не меняются, данные тоже.
--   set_user_plan — вместе с планом снимает автопродление: иначе подаренный позже Pro списывал бы со старой карты;
--   extend_plan   — отказывает, если доступ бессрочный (срок его урезал бы) или назначен переход на год
--                   (сдвиг срока молча отменил бы его, решение владельца 31.12.2026).
-- Тела — из 0027 (с проверкой is_admin() из 202607022) и 20261227120000.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/admin_gift_pro.sql.
-- ROLLBACK: вернуть тела из этих файлов.

CREATE OR REPLACE FUNCTION public.set_user_plan(
  target_user_id uuid,
  new_plan       text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_email text;
  v_old         public.profiles%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  SELECT value INTO v_admin_email FROM public.app_config WHERE key = 'admin_email';

  SELECT * INTO v_old FROM public.profiles WHERE user_id = target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.plan = new_plan THEN
    RETURN;
  END IF;

  -- Те же поля, что при понижении и покупке Lifetime. Новое автопродление — только новой оплатой.
  UPDATE public.profiles
  SET plan = new_plan,
      recurring_inv_id = NULL, cancel_at_period_end = false, last_billed_expiry = NULL,
      billing_attempts = 0, last_billed_at = NULL, renewal_reminder_sent_for = NULL
  WHERE user_id = target_user_id;

  INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
  VALUES (
    auth.uid(),
    v_admin_email,
    'set_plan',
    target_user_id,
    jsonb_build_object('old_plan', v_old.plan, 'new_plan', new_plan,
      'renewal_stopped', v_old.recurring_inv_id IS NOT NULL AND NOT v_old.cancel_at_period_end)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.extend_plan(
  target_user_id uuid,
  days           integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_email text;
  v_old         public.profiles%ROWTYPE;
  v_new_exp     timestamptz;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  SELECT LOWER(value) INTO v_admin_email FROM public.app_config WHERE key = 'admin_email';

  SELECT * INTO v_old FROM public.profiles WHERE user_id = target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;

  -- Тексты отказов админка показывает как есть, в том числе из вкладки, открытой до обновления.
  IF v_old.plan = 'lifetime' OR (v_old.plan = 'pro' AND v_old.plan_expires_at IS NULL) THEN
    RAISE EXCEPTION 'Дни не добавлены: доступ бессрочный, срок бы его урезал.' USING ERRCODE = '22023';
  END IF;
  IF v_old.annual_renewal_at IS NOT NULL THEN
    RAISE EXCEPTION 'Дни не добавлены: автор назначил переход на годовой Pro, новый срок отменил бы его.'
      USING ERRCODE = '22023';
  END IF;

  v_new_exp := GREATEST(COALESCE(v_old.plan_expires_at, now()), now())
               + (days || ' days')::interval;

  UPDATE public.profiles
  SET plan = 'pro', plan_expires_at = v_new_exp,
      -- План могли снять до этой миграции: карта осталась у Free, и Pro оживил бы списания с неё.
      recurring_inv_id = CASE WHEN v_old.plan = 'pro' THEN recurring_inv_id END,
      billing_attempts = CASE WHEN v_old.plan = 'pro' THEN billing_attempts ELSE 0 END,
      -- Обещанная дата списания позже нового срока — пауза остаётся. Иначе её снимет clear_subscription_pause.
      paused_for_expiry = CASE WHEN paused_until > v_new_exp THEN v_new_exp ELSE paused_for_expiry END
  WHERE user_id = target_user_id;

  INSERT INTO public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
  VALUES (
    auth.uid(),
    v_admin_email,
    'extend_plan',
    target_user_id,
    jsonb_build_object('days', days, 'new_expires_at', v_new_exp)
  );
END;
$$;
