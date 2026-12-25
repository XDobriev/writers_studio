-- 1. Письма обращаются по имени: сначала имя из профиля, потом из аккаунта. Telegram и VK кладут его
--    в first_name, и раньше таким авторам писали по началу адреса.
-- 2. Лимит писем на один ящик обходился написанием домена буквами Unicode: такие адреса отклоняются.
-- Тела функций взяты из 20261225120000_letters_consent.sql и 20261222191000_invitation_recipient_limit.sql,
-- изменены только обращение и проверка адреса. Права сохраняются: CREATE OR REPLACE.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/letters_consent.sql,
-- supabase/tests/book_invitations_recipient_limit.sql.
--
-- ROLLBACK: вернуть пять функций из названных миграций;
--           drop function public.letters_name(text, jsonb, text);

CREATE OR REPLACE FUNCTION public.letters_name(p_display_name text, p_meta jsonb, p_address text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT COALESCE(
    NULLIF(btrim(p_display_name), ''),
    NULLIF(btrim(p_meta->>'full_name'), ''),
    NULLIF(btrim(p_meta->>'name'), ''),
    NULLIF(btrim(p_meta->>'first_name'), ''),
    split_part(p_address, '@', 1)
  );
$$;
REVOKE ALL ON FUNCTION public.letters_name(text, jsonb, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_inactive_users_for_retention()
RETURNS TABLE(user_id uuid, email text, display_name text, book_title text, unsubscribe_token uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    p.user_id,
    public.letters_address(u.email, u.email_confirmed_at, p.contact_email),
    public.letters_name(p.display_name, u.raw_user_meta_data, public.letters_address(u.email, u.email_confirmed_at, p.contact_email)) AS display_name,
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
      public.letters_name(p.display_name, u.raw_user_meta_data, public.letters_address(u.email, u.email_confirmed_at, p.contact_email)) AS display_name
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
    public.letters_name(p.display_name, u.raw_user_meta_data, public.letters_address(u.email, u.email_confirmed_at, p.contact_email)),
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
  -- Не-ASCII: почта сводит «ｇmail.com» к gmail.com, и лимит на ящик обходился бы.
  -- Те же правила адреса и единого вида ящика, что в create_book_invitation.
  IF length(v_email) > 254 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR v_email ~ '[]<>()[,;:"\\]'
     OR right(v_email, 1) = '.' OR v_email ~ '\.local$' OR v_email ~ '[^\x21-\x7e]' THEN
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

create or replace function public.create_book_invitation(
  p_book uuid, p_email text, p_role text
) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_local  text;
  v_domain text;
  v_hash   text;
  v_token  text;
begin
  if v_uid is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if not exists (select 1 from public.books where id = p_book and user_id = v_uid) then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if p_role not in ('editor', 'viewer') then
    raise exception 'invalid role' using errcode = '22023';
  end if;
  -- Скобки, кавычки и разделители отклоняются: «x<имя@почта>» — тот же ящик под новой строкой.
  -- Не-ASCII тоже: почта сводит «ｇmail.com» к gmail.com, а хеш был бы другим.
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or v_email ~ '[]<>()[,;:"\\]' or right(v_email, 1) = '.' or v_email ~ '[^\x21-\x7e]') then
    raise exception 'invalid email' using errcode = '22023';
  end if;

  -- Лимиты: не более 20 приглашений в сутки и 3 соавторов+ожидающих на книгу.
  -- Замок: параллельные запросы не должны видеть один и тот же счётчик.
  perform pg_advisory_xact_lock(hashtext('invite:' || v_uid::text));
  delete from private.invitation_sends where created_at <= now() - interval '1 day';
  if (select count(*) from private.invitation_sends where user_id = v_uid) >= 20 then
    raise exception 'rate_limit' using errcode = 'P0001';
  end if;

  if v_email is not null then
    -- Один ящик под разными строками. Только для хеша: письмо уходит на введённый адрес.
    v_local := regexp_replace(split_part(v_email, '@', 1), '\+.*$', '');
    v_domain := split_part(v_email, '@', 2);
    if v_domain in ('gmail.com', 'googlemail.com') then
      v_domain := 'gmail.com';
      v_local := replace(v_local, '.', '');
    elsif v_domain in ('yandex.ru', 'ya.ru', 'yandex.com', 'yandex.by', 'yandex.kz', 'yandex.ua', 'narod.ru') then
      v_domain := 'yandex.ru';
      v_local := replace(v_local, '.', '-');
    end if;
    v_hash := encode(sha256(convert_to(v_local || '@' || v_domain, 'utf8')), 'hex');
    perform pg_advisory_xact_lock(hashtext('invite-to:' || v_hash));
    if (select count(*) from private.invitation_sends where email_hash = v_hash) >= 2 then
      raise exception 'recipient_limit' using errcode = 'P0001';
    end if;

    delete from public.book_invitations
     where book_id = p_book and email = v_email and accepted_at is null;
  end if;

  if (select count(*) from public.book_collaborators where book_id = p_book)
     + (select count(*) from public.book_invitations
         where book_id = p_book and accepted_at is null and expires_at > now()) >= 3 then
    raise exception 'collaborator_limit' using errcode = 'P0001';
  end if;

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.book_invitations (book_id, email, role, token_hash, invited_by)
  values (p_book, v_email, p_role, encode(sha256(convert_to(v_token, 'utf8')), 'hex'), v_uid);
  insert into private.invitation_sends (user_id, email_hash) values (v_uid, v_hash);

  return v_token;
end;
$$;
