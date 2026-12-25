-- G-24: служебные письма — проба Pro началась, проба заканчивается, автопродление отключено, Pro закончился.
--
-- private.service_letters: что уже отправлено; одно событие — одно письмо.
-- claim_service_letters(p_cancelled_by): выбирает письма, которым пора уйти, и сразу помечает их отправленными.
--   Без параметра — письма по расписанию (pg_cron → service-letters, каждый час с 10 до 19 МСК),
--   с параметром — только «автопродление отключено» этому автору (cancel-subscription, сразу).
-- release_service_letter: письмо не ушло, вернуть в очередь до следующего запуска.
-- Письма без предложений, поэтому согласие на рассылку не проверяется. Тексты: _shared/serviceLetters.ts.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/service_letters.sql.
--
-- ROLLBACK:
--   select cron.unschedule('service-letters-hourly');
--   invoke_edge_function — восстановить из 20261206231000_weekly_report_founder_letter.sql;
--   drop function public.claim_service_letters(uuid), public.release_service_letter(uuid, text, timestamptz);
--   drop table private.service_letters;

CREATE TABLE IF NOT EXISTS private.service_letters (
  user_id  uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  letter   text NOT NULL CHECK (letter IN ('trial_started', 'trial_ending', 'renewal_cancelled', 'pro_ended')),
  -- Дата, о которой письмо: конец пробы или конец оплаченного периода.
  ends_at  timestamptz NOT NULL,
  sent_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, letter, ends_at)
);
ALTER TABLE private.service_letters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.service_letters FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.claim_service_letters(p_cancelled_by uuid DEFAULT NULL)
RETURNS TABLE (user_id uuid, letter text, ends_at timestamptz, email text, variant text)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH people AS (
    SELECT p.*, public.renewal_pending(p) AS charging,
      -- О деньгах пишем и на адрес со страницы оплаты: у вошедших через Telegram и VK своего нет.
      public.letters_address(u.email, u.email_confirmed_at, NULL) AS own_email,
      public.letters_address(u.email, u.email_confirmed_at, p.billing_email) AS paid_email
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.user_id
    WHERE NOT p.is_test
      AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until < now())
      AND (p_cancelled_by IS NULL OR p.user_id = p_cancelled_by)
  ),
  trials AS (
    SELECT * FROM people p
    WHERE p.trial_ends_at > now()
      -- Уже оплатившему Pro или Lifetime о пробе не пишем.
      AND NOT (p.plan = 'lifetime' OR (p.plan = 'pro' AND (
        p.plan_expires_at IS NULL OR p.plan_expires_at > now() OR (NOT p.cancel_at_period_end AND p.charging))))
  ),
  due AS (
    SELECT t.user_id, 'trial_started' AS letter, t.trial_ends_at AS ends_at, t.own_email AS email, t.trial_source AS variant
    FROM trials t
    WHERE p_cancelled_by IS NULL AND t.trial_started_at > now() - interval '24 hours'
    UNION ALL
    -- Накануне по московскому календарю.
    SELECT t.user_id, 'trial_ending', t.trial_ends_at, t.own_email, NULL
    FROM trials t
    WHERE p_cancelled_by IS NULL
      AND (t.trial_ends_at AT TIME ZONE 'Europe/Moscow')::date = (now() AT TIME ZONE 'Europe/Moscow')::date + 1
    UNION ALL
    -- «Новых списаний не будет» — неправда, пока идёт уже начатое списание.
    SELECT p.user_id, 'renewal_cancelled', p.plan_expires_at, p.paid_email, NULL
    FROM people p
    WHERE p.plan = 'pro' AND p.cancel_at_period_end AND p.recurring_inv_id IS NOT NULL
      AND p.plan_expires_at > now() AND NOT p.charging
      -- По расписанию — повтор для тех, кто отменил сам, а письмо сразу не ушло.
      AND (p_cancelled_by IS NOT NULL OR EXISTS (
        SELECT 1 FROM public.admin_audit_log a
         WHERE a.target_user_id = p.user_id AND a.action = 'subscription_cancelled'
           AND a.created_at > now() - interval '2 days'))
    UNION ALL
    -- Возврат денег сюда не попадает: у него своё действие в журнале.
    SELECT p.user_id, 'pro_ended', (a.payload ->> 'plan_expires_at')::timestamptz, p.paid_email,
      CASE WHEN p.billing_failure_notified_for = (a.payload ->> 'plan_expires_at')::timestamptz THEN 'declined' END
    FROM people p
    JOIN public.admin_audit_log a ON a.target_user_id = p.user_id
    WHERE p_cancelled_by IS NULL
      AND a.action IN ('subscription_expired', 'subscription_lapsed')
      AND a.created_at > now() - interval '2 days'
      -- Успел оплатить снова или включил пробу: бесплатного плана у него нет.
      AND NOT public.is_paid(p.user_id)
  ),
  claimed AS (
    INSERT INTO private.service_letters AS s (user_id, letter, ends_at)
    SELECT d.user_id, d.letter, d.ends_at FROM due d
    WHERE d.email IS NOT NULL AND d.ends_at IS NOT NULL
    ON CONFLICT DO NOTHING
    RETURNING s.user_id, s.letter, s.ends_at
  )
  SELECT DISTINCT ON (c.user_id, c.letter, c.ends_at) c.user_id, c.letter, c.ends_at, d.email, d.variant
  FROM claimed c
  JOIN due d ON d.user_id = c.user_id AND d.letter = c.letter AND d.ends_at = c.ends_at;
$$;
REVOKE ALL ON FUNCTION public.claim_service_letters(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_service_letters(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.release_service_letter(p_user_id uuid, p_letter text, p_ends_at timestamptz)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  DELETE FROM private.service_letters s
   WHERE s.user_id = p_user_id AND s.letter = p_letter AND s.ends_at = p_ends_at;
$$;
REVOKE ALL ON FUNCTION public.release_service_letter(uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_service_letter(uuid, text, timestamptz) TO service_role;

-- Тело из 20261206231000, в списке добавлена service-letters. Права сохраняются: CREATE OR REPLACE.
CREATE OR REPLACE FUNCTION public.invoke_edge_function(p_function text, p_secret_name text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_secret text;
  v_request_id bigint;
BEGIN
  IF p_function NOT IN ('billing-scheduler', 'retention-email', 'weekly-report', 'service-letters') THEN
    RAISE EXCEPTION 'function not allowed: %', p_function USING ERRCODE = '42501';
  END IF;

  SELECT decrypted_secret INTO v_secret
    FROM vault.decrypted_secrets
   WHERE name = p_secret_name
   LIMIT 1;

  IF v_secret IS NULL THEN
    RAISE WARNING 'invoke_edge_function: vault secret % is missing, % skipped', p_secret_name, p_function;
    RETURN NULL;
  END IF;

  SELECT net.http_post(
    url := 'https://joaxeoavjvlqmtlepkrr.supabase.co/functions/v1/' || p_function,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 300000
  ) INTO v_request_id;

  RETURN v_request_id;
END;
$$;

DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    PERFORM cron.schedule(
      'service-letters-hourly',
      '10 7-16 * * *',
      $job$select public.invoke_edge_function('service-letters', 'cron_secret')$job$
    );
  ELSE
    RAISE NOTICE 'pg_cron/pg_net not installed — service letters not scheduled';
  END IF;
END
$cron$;
