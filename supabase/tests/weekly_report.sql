-- G-2: выборки недельного отчёта и письма основателя (20261206231000). Запуск: npm run db:replay.
BEGIN;

DO $$
DECLARE
  a uuid := 'b2000000-0000-4000-8000-00000000000a';  -- согласие, писал 3 дня подряд до сегодня
  b uuid := 'b2000000-0000-4000-8000-00000000000b';  -- писал, но без согласия
  c uuid := 'b2000000-0000-4000-8000-00000000000c';  -- согласие, на этой неделе не писал
  d uuid := 'b2000000-0000-4000-8000-00000000000d';  -- согласие, писал сегодня и 8 дней назад
  e uuid := 'b2000000-0000-4000-8000-00000000000e';  -- согласие, отчёт уже ушёл 2 дня назад
  t date := (timezone('Europe/Moscow', now()))::date;
  bk uuid;
  r record;
  n integer;
BEGIN
  INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data, last_sign_in_at, created_at)
  SELECT id, 'wr-' || right(id::text, 1) || '@example.test', now(),
         jsonb_build_object('marketing_consent', CASE WHEN id = b THEN 'false' ELSE 'true' END, 'full_name', 'Автор ' || right(id::text, 1)),
         now() - interval '20 days', '2000-01-01'::timestamptz + make_interval(hours => ord::int)
  FROM unnest(ARRAY[a, b, c, d, e]) WITH ORDINALITY AS x(id, ord);

  SELECT count(*) INTO n FROM public.profiles WHERE user_id IN (a, c, d, e) AND marketing_consent;
  IF n <> 4 THEN RAISE EXCEPTION 'согласие из регистрации не записано: %', n; END IF;

  UPDATE public.profiles SET plan = 'pro', plan_expires_at = now() + interval '30 days' WHERE user_id = a;  -- две книги
  UPDATE public.profiles SET weekly_report_sent_at = now() - interval '2 days' WHERE user_id = e;

  -- a: книга с целью 100; 150, 50, 200 слов за три последних дня → 400 слов, 3 дня, серия 3, цель 2 дня.
  INSERT INTO public.books (user_id, title, daily_goal) VALUES (a, 'Книга А', 100) RETURNING id INTO bk;
  INSERT INTO public.writing_snapshots (book_id, user_id, date, words, written_words) VALUES
    (bk, a, t - 2, 150, 150), (bk, a, t - 1, 200, 50), (bk, a, t, 400, 200)
  ON CONFLICT (book_id, date) DO UPDATE SET written_words = excluded.written_words;
  -- вторая книга a с меньшим объёмом — не главная
  INSERT INTO public.books (user_id, title) VALUES (a, 'Книга А2') RETURNING id INTO bk;
  INSERT INTO public.writing_snapshots (book_id, user_id, date, words, written_words) VALUES (bk, a, t, 30, 30)
  ON CONFLICT (book_id, date) DO UPDATE SET written_words = excluded.written_words;

  INSERT INTO public.books (user_id, title) VALUES (b, 'Книга Б') RETURNING id INTO bk;
  INSERT INTO public.writing_snapshots (book_id, user_id, date, words, written_words) VALUES (bk, b, t, 10, 10)
  ON CONFLICT (book_id, date) DO UPDATE SET written_words = excluded.written_words;

  INSERT INTO public.books (user_id, title) VALUES (c, 'Книга В') RETURNING id INTO bk;
  INSERT INTO public.writing_snapshots (book_id, user_id, date, words, written_words) VALUES (bk, c, t - 9, 10, 10)
  ON CONFLICT (book_id, date) DO UPDATE SET written_words = excluded.written_words;

  INSERT INTO public.books (user_id, title) VALUES (d, 'Книга Г') RETURNING id INTO bk;
  INSERT INTO public.writing_snapshots (book_id, user_id, date, words, written_words) VALUES
    (bk, d, t - 8, 10, 10), (bk, d, t, 25, 15)
  ON CONFLICT (book_id, date) DO UPDATE SET written_words = excluded.written_words;

  INSERT INTO public.books (user_id, title) VALUES (e, 'Книга Д') RETURNING id INTO bk;
  INSERT INTO public.writing_snapshots (book_id, user_id, date, words, written_words) VALUES (bk, e, t, 10, 10)
  ON CONFLICT (book_id, date) DO UPDATE SET written_words = excluded.written_words;

  SELECT count(*) INTO n FROM public.get_weekly_report_recipients() WHERE user_id IN (a, b, c, d, e);
  IF n <> 2 THEN RAISE EXCEPTION 'ожидались только a и d, получено %', n; END IF;

  SELECT * INTO r FROM public.get_weekly_report_recipients() WHERE user_id = a;
  IF (r.words_week, r.active_days, r.streak, r.book_title, r.daily_goal, r.goal_days) IS DISTINCT FROM (430, 3, 3, 'Книга А', 100, 2) THEN
    RAISE EXCEPTION 'a: неверная статистика %', r;
  END IF;
  IF r.display_name <> 'Автор a' OR r.unsubscribe_token IS NULL THEN RAISE EXCEPTION 'a: имя или токен %', r; END IF;

  SELECT * INTO r FROM public.get_weekly_report_recipients() WHERE user_id = d;
  IF (r.words_week, r.active_days, r.streak) IS DISTINCT FROM (15, 1, 1) THEN
    RAISE EXCEPTION 'd: день 8 дней назад попал в неделю или серию %', r;
  END IF;

  -- Письмо основателя: согласие, 14+ дней без входа, один раз.
  SELECT count(*) INTO n FROM public.get_founder_letter_candidates() WHERE user_id IN (a, b, c, d, e);
  IF n <> 4 THEN RAISE EXCEPTION 'основатель: ожидались a, c, d, e, получено %', n; END IF;
  UPDATE public.profiles SET founder_letter_sent_at = now() WHERE user_id = a;
  UPDATE auth.users SET last_sign_in_at = now() - interval '1 day' WHERE id = c;
  SELECT count(*) INTO n FROM public.get_founder_letter_candidates() WHERE user_id IN (a, c);
  IF n <> 0 THEN RAISE EXCEPTION 'основатель: повторная отправка или активный пользователь (%)', n; END IF;

  -- Клиент не может вызывать выборки.
  IF has_function_privilege('authenticated', 'public.get_weekly_report_recipients()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.get_founder_letter_candidates()', 'EXECUTE') THEN
    RAISE EXCEPTION 'выборки доступны клиенту';
  END IF;
END $$;

ROLLBACK;
