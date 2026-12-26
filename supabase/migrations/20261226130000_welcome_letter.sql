-- G-29: приветственное письмо новому автору — ещё одно служебное письмо в claim_service_letters.
--
-- Уходит один раз, ближайшим запуском service-letters (каждый час, 10:10–19:10 МСК), зарегистрированным за
-- последние сутки: прежние авторы его не получат. Письмо о начале пробы в день приветствия не уходит, ждёт утра.
-- Тело claim_service_letters — из 20261226120000, добавлены registered_at, ветка welcome и условие у trial_started.
-- Тексты: _shared/serviceLetters.ts. Функции service-letters и cancel-subscription выложить ДО этой миграции:
-- прежний код текста welcome не знает.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/service_letters.sql.
--
-- ROLLBACK:
--   claim_service_letters — восстановить из 20261226120000_service_letters.sql;
--   delete from private.service_letters where letter = 'welcome';
--   вернуть прежний CHECK service_letters_letter_check (без 'welcome').

ALTER TABLE private.service_letters DROP CONSTRAINT service_letters_letter_check;
ALTER TABLE private.service_letters ADD CONSTRAINT service_letters_letter_check
  CHECK (letter IN ('welcome', 'trial_started', 'trial_ending', 'renewal_cancelled', 'pro_ended'));
COMMENT ON COLUMN private.service_letters.ends_at IS
  'Дата, о которой письмо: конец пробы или оплаченного периода; у welcome — дата регистрации.';

-- Права сохраняются: CREATE OR REPLACE.
CREATE OR REPLACE FUNCTION public.claim_service_letters(p_cancelled_by uuid DEFAULT NULL)
RETURNS TABLE (user_id uuid, letter text, ends_at timestamptz, email text, variant text)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH people AS (
    SELECT p.*, u.created_at AS registered_at, public.renewal_pending(p) AS charging,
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
    WHERE p_cancelled_by IS NULL AND t.trial_started_at > now() - interval '36 hours'
      -- Сегодня уже ушло приветствие: письмо о пробе ждёт утра, поэтому и окно больше суток.
      AND NOT EXISTS (
        SELECT 1 FROM private.service_letters s
         WHERE s.user_id = t.user_id AND s.letter = 'welcome'
           AND (s.sent_at AT TIME ZONE 'Europe/Moscow')::date = (now() AT TIME ZONE 'Europe/Moscow')::date)
    UNION ALL
    -- Приветствие. Кто сразу включил пробу или оплатил, получает письмо об этом, а не два подряд.
    SELECT p.user_id, 'welcome', p.registered_at, p.own_email,
      CASE WHEN EXISTS (SELECT 1 FROM public.books b WHERE b.user_id = p.user_id AND NOT b.is_sample) THEN 'has_book' END
    FROM people p
    WHERE p_cancelled_by IS NULL
      AND p.registered_at > now() - interval '24 hours'
      AND p.trial_started_at IS NULL
      AND NOT public.is_paid(p.user_id)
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
