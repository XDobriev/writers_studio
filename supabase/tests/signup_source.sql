-- Проверка 20261222120000_signup_source.sql. Запускать в изолированном окружении.
begin;

do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  t uuid := gen_random_uuid();
  v_book uuid := gen_random_uuid();
  v_sample uuid := gen_random_uuid();
  v_src jsonb;
  v_leads json;
  v_lead json;
begin
  -- Почта: источник сохраняет триггер, лишние ключи и длинные значения отброшены.
  insert into auth.users (id, email, created_at, email_confirmed_at, raw_user_meta_data)
  values (a, 'a-' || a || '@example.test', now() - interval '10 days', now(), jsonb_build_object('signup_source',
    jsonb_build_object('source', 'instagram', 'landing', '/demo', 'medium', '', 'evil', 'x', 'campaign', repeat('я', 500))));
  select signup_source into v_src from public.profiles where user_id = a;
  if v_src is distinct from jsonb_build_object('source', 'instagram', 'landing', '/demo', 'campaign', repeat('я', 100)) then
    raise exception 'unexpected source: %', v_src;
  end if;

  -- Мусор вместо объекта не ломает регистрацию.
  insert into auth.users (id, email, raw_user_meta_data)
  values (b, 'b-' || b || '@example.test', '{"signup_source":["x", 1]}'),
         (c, 'c-' || c || '@example.test', '{"signup_source":"x"}'),
         (t, 't-' || t || '@example.test', null);
  if exists (select 1 from public.profiles where user_id in (b, c, t) and signup_source is not null)
     or (select count(*) from public.profiles where user_id in (b, c, t)) <> 3 then
    raise exception 'malformed source broke signup';
  end if;

  if has_column_privilege('authenticated', 'public.profiles', 'signup_source', 'UPDATE') then
    raise exception 'user can rewrite the source directly';
  end if;
  if has_function_privilege('anon', 'public.record_signup_source(jsonb)', 'EXECUTE')
     or has_function_privilege('anon', 'public.get_admin_leads()', 'EXECUTE') then
    raise exception 'anon can call source functions';
  end if;

  -- Соцсеть: пишется один раз, только себе и только новому аккаунту.
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.record_signup_source('{"referrer":"vk.com","landing":"/"}');
  perform public.record_signup_source('{"referrer":"dzen.ru","landing":"/"}');
  reset role;
  if (select signup_source ->> 'referrer' from public.profiles where user_id = b) is distinct from 'vk.com' then
    raise exception 'first source must win';
  end if;
  if (select signup_source from public.profiles where user_id = c) is not null then
    raise exception 'source leaked to another user';
  end if;

  update public.profiles set created_at = now() - interval '2 hours' where user_id = c;
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.record_signup_source('{"referrer":"vk.com"}');
  reset role;
  if (select signup_source from public.profiles where user_id = c) is not null then
    raise exception 'old account got a source';
  end if;

  -- Обычный пользователь отчёт не читает.
  begin
    set local role authenticated;
    perform public.get_admin_leads();
    raise exception 'leads are readable by a regular user';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- Шаги автора a. Учебная книга не в счёт.
  insert into public.books (id, user_id, title) values (v_book, a, 'Роман');
  insert into public.books (id, user_id, title, is_sample) values (v_sample, a, 'Учебная', true);
  insert into public.characters (book_id, user_id, name) values (v_book, a, 'Анна'), (v_sample, a, 'Борис');
  update public.books set words = 600 where id = v_book;
  update public.books set words = 900 where id = v_sample;
  insert into public.payments (user_id, inv_id, amount, plan, source) values (a, 'lead-test-' || a, 399, 'pro', 'checkout');
  insert into public.writing_snapshots (book_id, user_id, date, words, written_words)
  values (v_sample, a, timezone('Europe/Moscow', now() - interval '10 days')::date + 2, 10, 10),
         (v_book, a, timezone('Europe/Moscow', now() - interval '10 days')::date, 10, 10),
         (v_book, a, timezone('Europe/Moscow', now() - interval '10 days')::date + 8, 10, 10);
  update public.profiles set is_test = true where user_id = t;

  perform set_config('request.jwt.claims',
    json_build_object('sub', a, 'role', 'authenticated', 'app_metadata', json_build_object('role', 'admin'))::text, true);
  v_leads := public.get_admin_leads();
  if exists (select 1 from json_array_elements(v_leads) l where (l ->> 'id')::uuid = t) then
    raise exception 'test account is among leads';
  end if;
  select l into v_lead from json_array_elements(v_leads) l where (l ->> 'id')::uuid = a;
  if (v_lead ->> 'confirmed', v_lead ->> 'has_text', v_lead ->> 'activated', v_lead ->> 'returned',
      v_lead ->> 'trial', v_lead ->> 'checkout', v_lead ->> 'paid')
     is distinct from ('true', 'true', 'false', 'false', 'false', 'true', 'false') then
    raise exception 'unexpected steps: %', v_lead;
  end if;
  select l into v_lead from json_array_elements(v_leads) l where (l ->> 'id')::uuid = b;
  if v_lead ->> 'has_text' is distinct from 'false' or v_lead ->> 'confirmed' is distinct from 'false' then
    raise exception 'empty account must have no steps: %', v_lead;
  end if;

  insert into public.characters (book_id, user_id, name) values (v_book, a, 'Вера');
  insert into public.writing_snapshots (book_id, user_id, date, words, written_words)
  values (v_book, a, timezone('Europe/Moscow', now() - interval '10 days')::date + 7, 10, 10);
  update public.profiles set trial_started_at = now() where user_id = a;
  update public.payments set confirmed_at = now() where user_id = a;
  select l into v_lead from json_array_elements(public.get_admin_leads()) l where (l ->> 'id')::uuid = a;
  if (v_lead ->> 'activated', v_lead ->> 'returned', v_lead ->> 'trial', v_lead ->> 'trial_auto', v_lead ->> 'paid')
     is distinct from ('true', 'true', 'true', 'false', 'true') then
    raise exception 'steps were not counted: %', v_lead;
  end if;
end $$;

rollback;
