-- Вопрос о письмах после 500 слов или импорта и почта для вошедших через Telegram и VK.
-- Описание: docs/features/letters-consent.md.
--
-- Вопрос задаётся один раз: ответ (или прежнее решение о письмах) больше не даёт ему появиться.
-- offers_consent — согласие с текстом, где прямо названы предложения по тарифам. Согласие из формы
-- регистрации его не даёт: там о предложениях не сказано.
-- Адрес для Telegram и VK действует только после нажатия кнопки в письме; вход он не меняет.
-- Отказ от писем стирает адрес: другой цели у него нет.
--
-- Порядок: миграция → Edge Function confirm-contact-email → клиент (он читает новые колонки профиля).
--
-- ROLLBACK (после отката клиента):
--   select cron.unschedule('contact-email-cleanup');
--   вернуть get_inactive_users_for_retention из 20261204093556, get_weekly_report_recipients
--     и get_founder_letter_candidates из 20261206231000;
--   drop trigger letters_withdrawn on public.profiles;
--   drop function public.answer_letters(boolean), public.confirm_contact_email(text),
--     public.request_contact_email(uuid, text), public.letters_address(text, timestamptz, text),
--     private.letters_withdrawn(), private.cleanup_contact_email_requests();
--   drop table private.contact_email_requests;
--   alter table public.profiles drop column letters_answered_at, drop column offers_consent,
--     drop column contact_email, drop column contact_email_pending;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS letters_answered_at timestamptz,
  ADD COLUMN IF NOT EXISTS offers_consent boolean NOT NULL DEFAULT false,
  -- только подтверждённый адрес
  ADD COLUMN IF NOT EXISTS contact_email text,
  ADD COLUMN IF NOT EXISTS contact_email_pending text;
-- UPDATE этих колонок роли authenticated не выдаётся: только через функции ниже.

CREATE TABLE IF NOT EXISTS private.contact_email_requests (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  email      text NOT NULL,
  -- единый вид ящика: для лимита писем на один адрес
  email_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contact_email_requests_user_idx ON private.contact_email_requests (user_id, created_at);
CREATE INDEX IF NOT EXISTS contact_email_requests_hash_idx ON private.contact_email_requests (email_hash, created_at);
ALTER TABLE private.contact_email_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.contact_email_requests FROM PUBLIC, anon, authenticated;

-- Отзыв согласия любым путём (настройки, ссылка из письма, прежний клиент).
CREATE OR REPLACE FUNCTION private.letters_withdrawn()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.offers_consent := false;
  NEW.contact_email := NULL;
  NEW.contact_email_pending := NULL;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.letters_withdrawn() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS letters_withdrawn ON public.profiles;
CREATE TRIGGER letters_withdrawn
  BEFORE UPDATE OF marketing_consent ON public.profiles
  FOR EACH ROW WHEN (NOT NEW.marketing_consent)
  EXECUTE FUNCTION private.letters_withdrawn();

-- Ответ на вопрос о письмах и переключатель в настройках.
CREATE OR REPLACE FUNCTION public.answer_letters(p_consent boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_consent IS NULL THEN
    RAISE EXCEPTION 'consent is required' USING ERRCODE = '22023';
  END IF;
  UPDATE public.profiles
     SET marketing_consent = p_consent,
         offers_consent = p_consent,
         marketing_consent_at = CASE
           WHEN marketing_consent IS DISTINCT FROM p_consent OR offers_consent IS DISTINCT FROM p_consent THEN now()
           ELSE marketing_consent_at END,
         letters_answered_at = now()
   WHERE user_id = (SELECT auth.uid());
END;
$$;
REVOKE ALL ON FUNCTION public.answer_letters(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.answer_letters(boolean) TO authenticated;

-- Токен подтверждения. Только service_role: сам автор токен получить не должен, иначе подтвердит чужой адрес.
CREATE OR REPLACE FUNCTION public.request_contact_email(p_user uuid, p_email text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email  text := lower(btrim(coalesce(p_email, '')));
  v_local  text;
  v_domain text;
  v_hash   text;
  v_token  text;
BEGIN
  -- Те же правила адреса и единого вида ящика, что в create_book_invitation.
  IF length(v_email) > 254 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR v_email ~ '[]<>()[,;:"\\]'
     OR right(v_email, 1) = '.' OR v_email ~ '\.local$' THEN
    RAISE EXCEPTION 'invalid email' USING ERRCODE = '22023';
  END IF;
  -- У вошедших по почте адрес уже есть.
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user AND email ~* '\.local$') THEN
    RAISE EXCEPTION 'not_needed' USING ERRCODE = 'P0001';
  END IF;

  v_local := regexp_replace(split_part(v_email, '@', 1), '\+.*$', '');
  v_domain := split_part(v_email, '@', 2);
  IF v_domain IN ('gmail.com', 'googlemail.com') THEN
    v_domain := 'gmail.com';
    v_local := replace(v_local, '.', '');
  ELSIF v_domain IN ('yandex.ru', 'ya.ru', 'yandex.com', 'yandex.by', 'yandex.kz', 'yandex.ua', 'narod.ru') THEN
    v_domain := 'yandex.ru';
    v_local := replace(v_local, '.', '-');
  END IF;
  v_hash := encode(sha256(convert_to(v_local || '@' || v_domain, 'utf8')), 'hex');

  -- Письмо уходит на неподтверждённый адрес: не больше 5 в сутки с аккаунта и 2 на один ящик.
  PERFORM pg_advisory_xact_lock(hashtext('contact-email:' || p_user::text));
  IF (SELECT count(*) FROM private.contact_email_requests
       WHERE user_id = p_user AND created_at > now() - interval '1 day') >= 5 THEN
    RAISE EXCEPTION 'rate_limit' USING ERRCODE = 'P0001';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('contact-email-to:' || v_hash));
  IF (SELECT count(*) FROM private.contact_email_requests
       WHERE email_hash = v_hash AND created_at > now() - interval '1 day') >= 2 THEN
    RAISE EXCEPTION 'recipient_limit' USING ERRCODE = 'P0001';
  END IF;

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  INSERT INTO private.contact_email_requests (token_hash, user_id, email, email_hash)
  VALUES (encode(sha256(convert_to(v_token, 'utf8')), 'hex'), p_user, v_email, v_hash);
  UPDATE public.profiles SET contact_email_pending = v_email WHERE user_id = p_user;
  RETURN v_token;
END;
$$;
REVOKE ALL ON FUNCTION public.request_contact_email(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_contact_email(uuid, text) TO service_role;

-- Кнопка на странице из письма: без входа, право даёт знание токена. false — ссылка не действует.
CREATE OR REPLACE FUNCTION public.confirm_contact_email(p_token text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user  uuid;
  v_email text;
BEGIN
  SELECT r.user_id, r.email INTO v_user, v_email
    FROM private.contact_email_requests r
   WHERE r.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex')
     AND r.created_at > now() - interval '7 days';
  IF NOT FOUND THEN RETURN false; END IF;

  -- Действует ссылка на последний введённый адрес; повторное нажатие не ошибка.
  UPDATE public.profiles
     SET contact_email = v_email, contact_email_pending = NULL
   WHERE user_id = v_user AND marketing_consent
     AND (contact_email_pending = v_email OR (contact_email_pending IS NULL AND contact_email = v_email));
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_contact_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.confirm_contact_email(text) TO anon, authenticated;

-- Неподтверждённый адрес хранится, пока действует ссылка.
CREATE OR REPLACE FUNCTION private.cleanup_contact_email_requests()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM private.contact_email_requests WHERE created_at <= now() - interval '7 days';
  UPDATE public.profiles p SET contact_email_pending = NULL
   WHERE p.contact_email_pending IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM private.contact_email_requests r WHERE r.user_id = p.user_id);
END;
$$;
REVOKE ALL ON FUNCTION private.cleanup_contact_email_requests() FROM PUBLIC, anon, authenticated;

DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('contact-email-cleanup', '40 3 * * *', $job$select private.cleanup_contact_email_requests()$job$);
  ELSE
    RAISE NOTICE 'pg_cron not installed — contact email cleanup not scheduled';
  END IF;
END
$cron$;

-- Куда слать письма по согласию: почта входа, а у Telegram и VK — подтверждённая. NULL — некуда.
CREATE OR REPLACE FUNCTION public.letters_address(p_auth_email text, p_auth_confirmed timestamptz, p_contact_email text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT CASE
    WHEN p_auth_email ~* '\.local$' THEN p_contact_email
    WHEN p_auth_confirmed IS NOT NULL THEN p_auth_email
  END;
$$;
REVOKE ALL ON FUNCTION public.letters_address(text, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.letters_address(text, timestamptz, text) TO service_role;

-- Выборки рассылок: условия прежние, изменился только адрес. Права сохраняются (CREATE OR REPLACE).
CREATE OR REPLACE FUNCTION public.get_inactive_users_for_retention()
RETURNS TABLE(user_id uuid, email text, display_name text, book_title text, unsubscribe_token uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    p.user_id,
    public.letters_address(u.email, u.email_confirmed_at, p.contact_email),
    COALESCE(
      u.raw_user_meta_data->>'full_name',
      u.raw_user_meta_data->>'name',
      split_part(public.letters_address(u.email, u.email_confirmed_at, p.contact_email), '@', 1)
    ) AS display_name,
    (SELECT b.title FROM public.books b WHERE b.user_id = p.user_id ORDER BY b.updated_at DESC LIMIT 1) AS book_title,
    p.unsubscribe_token
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.user_id
  WHERE
    p.marketing_consent
    AND p.is_test = false
    AND public.letters_address(u.email, u.email_confirmed_at, p.contact_email) IS NOT NULL
    AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until < now())
    AND (u.last_sign_in_at IS NULL OR u.last_sign_in_at < now() - interval '7 days')
    AND (p.retention_email_sent_at IS NULL OR p.retention_email_sent_at < now() - interval '7 days')
    AND EXISTS (SELECT 1 FROM public.books b WHERE b.user_id = p.user_id);
$$;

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
    SELECT p.user_id, public.letters_address(u.email, u.email_confirmed_at, p.contact_email) AS email, p.unsubscribe_token,
      COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', split_part(public.letters_address(u.email, u.email_confirmed_at, p.contact_email), '@', 1)) AS display_name
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.user_id
    WHERE p.marketing_consent
      AND p.is_test = false
      AND public.letters_address(u.email, u.email_confirmed_at, p.contact_email) IS NOT NULL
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
  SELECT p.user_id, public.letters_address(u.email, u.email_confirmed_at, p.contact_email),
    COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', split_part(public.letters_address(u.email, u.email_confirmed_at, p.contact_email), '@', 1)),
    p.unsubscribe_token
  FROM first_users f
  JOIN public.profiles p ON p.user_id = f.user_id
  JOIN auth.users u ON u.id = p.user_id
  WHERE p.marketing_consent
    AND p.founder_letter_sent_at IS NULL
    AND public.letters_address(u.email, u.email_confirmed_at, p.contact_email) IS NOT NULL
    AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until < now())
    AND (u.last_sign_in_at IS NULL OR u.last_sign_in_at < now() - interval '14 days');
$$;
