-- Проверка 20261225120000_letters_consent.sql. Запуск: npm run db:replay.
begin;

do $$
declare
  tg uuid := 'c3000000-0000-4000-8000-00000000000a';
  tg2 uuid := 'c3000000-0000-4000-8000-00000000000b';
  mail uuid := 'c3000000-0000-4000-8000-00000000000c';
  tok1 text; tok2 text; tok text;
  p public.profiles%rowtype;
  r record;
  c text;
  n integer;
begin
  if has_function_privilege('authenticated', 'public.request_contact_email(uuid, text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.request_contact_email(uuid, text)', 'EXECUTE') then
    raise exception 'client can get a confirmation token';
  end if;
  if has_function_privilege('anon', 'public.answer_letters(boolean)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.answer_letters(boolean)', 'EXECUTE')
     or not has_function_privilege('anon', 'public.confirm_contact_email(text)', 'EXECUTE') then
    raise exception 'wrong grants';
  end if;
  foreach c in array array['letters_answered_at', 'offers_consent', 'contact_email', 'contact_email_pending'] loop
    if has_column_privilege('authenticated', 'public.profiles', c, 'UPDATE') then raise exception 'user can write %', c; end if;
  end loop;
  if has_table_privilege('authenticated', 'private.contact_email_requests', 'SELECT') then raise exception 'requests are readable'; end if;

  insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data, raw_app_meta_data, last_sign_in_at) values
    (tg, 'tg-900001@telegram.local', now(), '{"first_name":"Аня"}', '{"telegram_id":900001}', now() - interval '20 days'),
    (tg2, 'vk-900002@vk.local', now(), '{}', '{"vk_id":900002}', now() - interval '20 days'),
    (mail, 'letters@example.test', now(), '{}', '{}', now() - interval '20 days');
  insert into public.books (user_id, title) values (tg, 'Книга'), (tg2, 'Книга'), (mail, 'Книга');

  -- Вошедшему по почте второй адрес не нужен, кривые адреса отклоняются.
  begin perform public.request_contact_email(mail, 'x@example.test'); raise exception 'accepted for mail account';
  exception when sqlstate 'P0001' then if sqlerrm <> 'not_needed' then raise; end if; end;
  foreach c in array array['', 'a', 'a@b', 'x<a@b.ru>', 'a@b.ru,c@d.ru', 'tg-1@telegram.local', 'a@b.ru.', 'a@ｇmail.com', 'a@gmail。com', U&'a\200B@b.ru', 'a@почта.рф'] loop
    begin perform public.request_contact_email(tg, c); raise exception 'accepted %', c;
    exception when invalid_parameter_value then null; end;
  end loop;

  tok1 := public.request_contact_email(tg, ' First@Example.test ');
  perform set_config('request.jwt.claims', json_build_object('sub', tg, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.answer_letters(true);
  reset role;
  select * into p from public.profiles where user_id = tg;
  if not p.marketing_consent or not p.offers_consent or p.marketing_consent_at is null or p.letters_answered_at is null
     or p.contact_email is not null or p.contact_email_pending <> 'first@example.test' then
    raise exception 'answer is not stored: %', p;
  end if;
  -- До подтверждения писать некуда.
  select count(*) into n from public.get_inactive_users_for_retention() where user_id = tg;
  if n <> 0 then raise exception 'letter to unconfirmed address'; end if;

  -- Исправил адрес: прежняя ссылка больше не действует.
  tok2 := public.request_contact_email(tg, 'second@example.test');
  set local role anon;
  if public.confirm_contact_email(tok1) then raise exception 'old link works'; end if;
  if public.confirm_contact_email('nope') or public.confirm_contact_email(null) then raise exception 'unknown token works'; end if;
  if not public.confirm_contact_email(tok2) or not public.confirm_contact_email(tok2) then raise exception 'link does not work twice'; end if;
  reset role;

  select * into r from public.get_inactive_users_for_retention() where user_id = tg;
  if r.email is distinct from 'second@example.test' or r.display_name <> 'Аня' then raise exception 'wrong recipient %', r; end if;
  -- Имя из профиля важнее имени из Telegram, во всех трёх письмах.
  update public.profiles set display_name = ' Анна Корн ' where user_id = tg;
  select display_name into c from public.get_inactive_users_for_retention() where user_id = tg;
  if c is distinct from 'Анна Корн' then raise exception 'retention name %', c; end if;
  select display_name into c from public.get_founder_letter_candidates() where user_id = tg;
  if c is distinct from 'Анна Корн' then raise exception 'founder name %', c; end if;
  if public.letters_name('', '{"name":" "}', 'second@example.test') <> 'second' then raise exception 'empty name is used'; end if;
  select email into c from public.get_founder_letter_candidates() where user_id = tg;
  if c is distinct from 'second@example.test' then raise exception 'founder letter address %', c; end if;
  insert into public.writing_snapshots (book_id, user_id, date, words, written_words)
    select id, tg, (timezone('Europe/Moscow', now()))::date, 10, 10 from public.books where user_id = tg
    on conflict (book_id, date) do update set written_words = excluded.written_words;
  select * into r from public.get_weekly_report_recipients() where user_id = tg;
  if r.email is distinct from 'second@example.test' or r.display_name <> 'Анна Корн' then raise exception 'weekly report recipient %', r; end if;

  -- Новый адрес до подтверждения не вытесняет прежний.
  tok := public.request_contact_email(tg, 'third@example.test');
  select * into p from public.profiles where user_id = tg;
  if p.contact_email <> 'second@example.test' or p.contact_email_pending <> 'third@example.test' then raise exception 'address replaced too early'; end if;

  -- Лимиты: 5 писем в сутки с аккаунта, 2 на ящик (Gmail с точками и «+» — тот же).
  perform public.request_contact_email(tg, 'fourth@gmail.com');
  perform public.request_contact_email(tg, 'four.th+x@gmail.com');
  begin perform public.request_contact_email(tg, 'sixth@example.test'); raise exception 'no account limit';
  exception when sqlstate 'P0001' then if sqlerrm <> 'rate_limit' then raise; end if; end;
  begin perform public.request_contact_email(tg2, 'f.ourth@googlemail.com'); raise exception 'no recipient limit';
  exception when sqlstate 'P0001' then if sqlerrm <> 'recipient_limit' then raise; end if; end;

  -- Отписка по ссылке из письма стирает адрес и согласие на предложения; ссылка подтверждения их не вернёт.
  tok := null;
  select unsubscribe_token into p.unsubscribe_token from public.profiles where user_id = tg;
  if not public.unsubscribe_marketing(p.unsubscribe_token) then raise exception 'unsubscribe failed'; end if;
  select * into p from public.profiles where user_id = tg;
  if p.marketing_consent or p.offers_consent or p.contact_email is not null or p.contact_email_pending is not null then
    raise exception 'withdrawal keeps data: %', p;
  end if;
  if public.confirm_contact_email(tok2) then raise exception 'link restores letters after unsubscribe'; end if;

  -- Просроченная ссылка и очистка.
  tok := public.request_contact_email(tg2, 'late@example.test');
  update public.profiles set marketing_consent = true where user_id = tg2;
  update private.contact_email_requests set created_at = now() - interval '8 days' where user_id = tg2;
  if public.confirm_contact_email(tok) then raise exception 'expired link works'; end if;
  perform private.cleanup_contact_email_requests();
  select contact_email_pending into c from public.profiles where user_id = tg2;
  if c is not null or exists (select 1 from private.contact_email_requests where user_id = tg2) then raise exception 'expired address is kept'; end if;

  -- Отказ запоминается и не выдаёт себя за отзыв согласия; почтовый аккаунт получает письма на адрес входа.
  perform set_config('request.jwt.claims', json_build_object('sub', mail, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.answer_letters(false);
  reset role;
  select * into p from public.profiles where user_id = mail;
  if p.letters_answered_at is null or p.marketing_consent or p.marketing_consent_at is not null then raise exception 'refusal: %', p; end if;
  set local role authenticated;
  perform public.answer_letters(true);
  reset role;
  select email into c from public.get_inactive_users_for_retention() where user_id = mail;
  if c is distinct from 'letters@example.test' then raise exception 'mail account address %', c; end if;
end $$;

rollback;
