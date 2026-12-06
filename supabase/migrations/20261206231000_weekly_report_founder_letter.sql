-- G-2: недельный отчёт (#21) и личное письмо основателя (#22), docs/email-map.md.
--
-- Недельный отчёт: воскресенье 18:00 МСК (15:00 UTC), pg_cron → weekly-report (Bearer = cron_secret
-- из Vault, тот же, что у retention-email). Получатели — согласие на письма, писали на этой неделе.
-- Письмо основателя: только вручную (founder-letter), первые 50 зарегистрированных, 14+ дней без
-- входа, один раз на человека.
-- Неделя — последние 7 дней по Москве, как у writing_snapshots. Слова — writing_snapshots.written_words.
--
-- ROLLBACK:
--   select cron.unschedule('weekly-report-sunday');
--   invoke_edge_function — восстановить из 20261022000900_cron_billing_retention.sql;
--   drop function public.get_weekly_report_recipients(), public.get_founder_letter_candidates();
--   alter table public.profiles drop column weekly_report_sent_at, drop column founder_letter_sent_at;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS weekly_report_sent_at  timestamptz,
  ADD COLUMN IF NOT EXISTS founder_letter_sent_at timestamptz;

-- Общие условия маркетинговых писем — как в get_inactive_users_for_retention (20261204093556).
CREATE OR REPLACE FUNCTION public.get_weekly_report_recipients()
RETURNS TABLE(
  user_id uuid, email text, display_name text, unsubscribe_token uuid,
  words_week integer, active_days integer, streak integer,
  book_title text, daily_goal integer, goal_days integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH today AS (
    SELECT (timezone('Europe/Moscow', now()))::date AS d
  ),
  eligible AS (
    SELECT p.user_id, u.email, p.unsubscribe_token,
      COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', split_part(u.email, '@', 1)) AS display_name
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.user_id
    WHERE p.marketing_consent
      AND p.is_test = false
      AND u.email IS NOT NULL
      AND u.email !~* '\.local$'
      AND u.email_confirmed_at IS NOT NULL
      AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until < now())
      AND (p.weekly_report_sent_at IS NULL OR p.weekly_report_sent_at < now() - interval '6 days')
  ),
  -- Слова по дням (все книги пользователя), год назад — с запасом для серии.
  daily AS (
    SELECT s.user_id, s.date, SUM(COALESCE(s.written_words, 0))::integer AS words
    FROM public.writing_snapshots s
    JOIN eligible e ON e.user_id = s.user_id
    CROSS JOIN today t
    WHERE s.date BETWEEN t.d - 365 AND t.d
    GROUP BY s.user_id, s.date
    HAVING SUM(COALESCE(s.written_words, 0)) > 0
  ),
  week AS (
    SELECT d.user_id, SUM(d.words)::integer AS words_week, COUNT(*)::integer AS active_days
    FROM daily d CROSS JOIN today t
    WHERE d.date > t.d - 7
    GROUP BY d.user_id
  ),
  -- Серия: непрерывный отрезок дней с текстом, который заканчивается сегодня или вчера.
  islands AS (
    SELECT d.user_id, d.date, d.date - (ROW_NUMBER() OVER (PARTITION BY d.user_id ORDER BY d.date))::integer AS grp
    FROM daily d
  ),
  streaks AS (
    SELECT i.user_id, COUNT(*)::integer AS streak
    FROM islands i
    CROSS JOIN today t
    WHERE i.grp = (
      SELECT i2.grp FROM islands i2
      WHERE i2.user_id = i.user_id AND i2.date >= t.d - 1
      ORDER BY i2.date DESC LIMIT 1
    )
    GROUP BY i.user_id
  ),
  -- Главная книга недели — где написано больше всего.
  book_week AS (
    SELECT s.user_id, s.book_id, SUM(COALESCE(s.written_words, 0)) AS words,
      ROW_NUMBER() OVER (PARTITION BY s.user_id ORDER BY SUM(COALESCE(s.written_words, 0)) DESC, s.book_id) AS rn
    FROM public.writing_snapshots s
    JOIN week w ON w.user_id = s.user_id
    CROSS JOIN today t
    WHERE s.date > t.d - 7
    GROUP BY s.user_id, s.book_id
  ),
  main_book AS (
    SELECT bw.user_id, b.title, b.daily_goal,
      (SELECT COUNT(*)::integer FROM public.writing_snapshots s, today t
        WHERE s.book_id = b.id AND s.date > t.d - 7
          AND b.daily_goal > 0 AND COALESCE(s.written_words, 0) >= b.daily_goal) AS goal_days
    FROM book_week bw
    JOIN public.books b ON b.id = bw.book_id
    WHERE bw.rn = 1
  )
  SELECT e.user_id, e.email, e.display_name, e.unsubscribe_token,
    w.words_week, w.active_days, COALESCE(st.streak, 0),
    mb.title, mb.daily_goal, COALESCE(mb.goal_days, 0)
  FROM eligible e
  JOIN week w ON w.user_id = e.user_id
  LEFT JOIN streaks st ON st.user_id = e.user_id
  LEFT JOIN main_book mb ON mb.user_id = e.user_id
  WHERE w.words_week > 0;
$$;

REVOKE ALL ON FUNCTION public.get_weekly_report_recipients() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_weekly_report_recipients() TO service_role;

CREATE OR REPLACE FUNCTION public.get_founder_letter_candidates()
RETURNS TABLE(user_id uuid, email text, display_name text, unsubscribe_token uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH first_users AS (
    -- «Первые 50» — по дате регистрации среди настоящих (не тестовых) аккаунтов.
    SELECT p.user_id
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.user_id
    WHERE p.is_test = false
    ORDER BY u.created_at, u.id
    LIMIT 50
  )
  SELECT p.user_id, u.email,
    COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', split_part(u.email, '@', 1)),
    p.unsubscribe_token
  FROM first_users f
  JOIN public.profiles p ON p.user_id = f.user_id
  JOIN auth.users u ON u.id = p.user_id
  WHERE p.marketing_consent
    AND p.founder_letter_sent_at IS NULL
    AND u.email IS NOT NULL
    AND u.email !~* '\.local$'
    AND u.email_confirmed_at IS NOT NULL
    AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until < now())
    AND (u.last_sign_in_at IS NULL OR u.last_sign_in_at < now() - interval '14 days');
$$;

REVOKE ALL ON FUNCTION public.get_founder_letter_candidates() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_founder_letter_candidates() TO service_role;

-- Разрешаем pg_cron вызывать weekly-report (founder-letter запускается только вручную).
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
  IF p_function NOT IN ('billing-scheduler', 'retention-email', 'weekly-report') THEN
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

REVOKE ALL ON FUNCTION public.invoke_edge_function(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.invoke_edge_function(text, text) TO service_role;

DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    PERFORM cron.schedule(
      'weekly-report-sunday',
      '0 15 * * 0',
      $job$select public.invoke_edge_function('weekly-report', 'cron_secret')$job$
    );
  ELSE
    RAISE NOTICE 'pg_cron/pg_net not installed — weekly report not scheduled';
  END IF;
END
$cron$;
