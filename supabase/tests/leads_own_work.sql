-- Проверка 20261231100000_leads_own_work.sql. Запускать в изолированном окружении.
begin;

do $$
declare
  importer uuid := gen_random_uuid();
  writer uuid := gen_random_uuid();
  late uuid := gen_random_uuid();
  sampler uuid := gen_random_uuid();
  coauthor uuid := gen_random_uuid();
  boss uuid := gen_random_uuid();
  tester uuid := gen_random_uuid();
  b_import uuid := gen_random_uuid();
  b_writer uuid := gen_random_uuid();
  b_late uuid := gen_random_uuid();
  b_sample uuid := gen_random_uuid();
  ch uuid;
  sc uuid;
  v_leads json;
  v json;
begin
  insert into auth.users (id, email, created_at, raw_app_meta_data)
  select id, 'g32-' || id || '@example.test', now() - interval '20 days', meta::jsonb
  from (values (importer, '{}'), (writer, '{}'), (late, '{}'), (sampler, '{}'), (coauthor, '{}'), (boss, '{"role":"admin"}'), (tester, '{}')) t(id, meta);
  update public.profiles set is_test = true where user_id = tester;
  update public.profiles set signup_source = '{"tz":"Mars/Olympus"}' where user_id = writer;

  insert into public.books (id, user_id, title, created_at, imported_words) values
    (b_import, importer, 'Импорт', now(), 4000),
    (b_writer, writer, 'Своя', now(), 0),
    (b_late, late, 'Поздний возврат', now() - interval '10 days', 0);
  insert into public.books (id, user_id, title, is_sample) values (b_sample, sampler, 'Учебная', true);

  -- Импорт с двумя героями и связью: правки не было.
  perform set_config('request.jwt.claims', json_build_object('sub', importer, 'role', 'authenticated')::text, true);
  insert into public.chapters (book_id, user_id, title, content, words) values (b_import, importer, 'Глава 1', '<p>Старый дом стоял.</p>', 4000) returning id into ch;
  insert into public.characters (book_id, user_id, name) values (b_import, importer, 'Анна'), (b_import, importer, 'Олег');
  update public.chapters set title = 'Глава первая', position = 3 where id = ch;
  update public.chapters set content = content where id = ch;
  if exists (select 1 from private.author_edit_days where user_id = importer) then
    raise exception 'import, renaming or an empty save counted as an edit';
  end if;

  -- Соавтор правит чужую книгу: это не работа со своей рукописью ни для кого.
  perform set_config('request.jwt.claims', json_build_object('sub', coauthor, 'role', 'authenticated')::text, true);
  update public.chapters set content = '<p>Соавтор.</p>' where id = ch;
  -- Служебная запись без пользователя.
  perform set_config('request.jwt.claims', '', true);
  update public.chapters set content = '<p>Старый дом стоял.</p>' where id = ch;
  if exists (select 1 from private.author_edit_days where user_id in (importer, coauthor)) then
    raise exception 'an edit by someone else was counted';
  end if;

  -- 400 слов без героев; незнакомый часовой пояс не мешает сохранить главу. Дважды одно и то же — один день.
  perform set_config('request.jwt.claims', json_build_object('sub', writer, 'role', 'authenticated')::text, true);
  insert into public.chapters (book_id, user_id, title) values (b_writer, writer, 'Глава 1') returning id into ch;
  update public.chapters set content = '<p>Первая сцена.</p>', words = 400 where id = ch;
  update public.chapters set content = '<p>Первая сцена!</p>', words = 400 where id = ch;
  if (select count(*) from private.author_edit_days where user_id = writer) <> 1 then
    raise exception 'repeated saves must give one day';
  end if;

  -- Замена слова без прироста в свободной сцене на десятый день.
  perform set_config('request.jwt.claims', json_build_object('sub', late, 'role', 'authenticated')::text, true);
  insert into public.draft_scenes (book_id, user_id, title, content, words) values (b_late, late, 'Сцена', '<p>Белый снег.</p>', 2) returning id into sc;
  update public.draft_scenes set content = '<p>Серый снег.</p>' where id = sc;

  perform set_config('request.jwt.claims', json_build_object('sub', sampler, 'role', 'authenticated')::text, true);
  insert into public.chapters (book_id, user_id, title) values (b_sample, sampler, 'Учебная') returning id into ch;
  update public.chapters set content = '<p>Проба.</p>' where id = ch;

  perform set_config('request.jwt.claims',
    json_build_object('sub', boss, 'role', 'authenticated', 'app_metadata', json_build_object('role', 'admin'))::text, true);
  v_leads := public.get_admin_leads();

  if exists (select 1 from json_array_elements(v_leads) l where (l ->> 'id')::uuid in (boss, tester)) then
    raise exception 'admin or test account is among leads';
  end if;
  if (select count(*) from json_array_elements(v_leads) l where (l ->> 'id')::uuid = writer) <> 1 then
    raise exception 'an author must be counted once';
  end if;

  select l into v from json_array_elements(v_leads) l where (l ->> 'id')::uuid = importer;
  if (v ->> 'has_text', v ->> 'activated', v ->> 'own_book', v ->> 'imported', v ->> 'edited', v ->> 'has_hero', v ->> 'linked', v ->> 'back_week', v ->> 'days_since_start')
     is distinct from ('true', 'true', 'true', 'true', 'false', 'true', 'false', 'false', '0') then
    raise exception 'importer: %', v;
  end if;

  select l into v from json_array_elements(v_leads) l where (l ->> 'id')::uuid = writer;
  if (v ->> 'activated', v ->> 'imported', v ->> 'edited', v ->> 'has_hero', v ->> 'back_next_day')
     is distinct from ('false', 'false', 'true', 'false', 'false') then
    raise exception 'writer: %', v;
  end if;

  select l into v from json_array_elements(v_leads) l where (l ->> 'id')::uuid = late;
  if (v ->> 'edited', v ->> 'back_next_day', v ->> 'back_week', v ->> 'back_later', v ->> 'days_since_start')
     is distinct from ('true', 'false', 'false', 'true', '10') then
    raise exception 'return on the tenth day: %', v;
  end if;

  select l into v from json_array_elements(v_leads) l where (l ->> 'id')::uuid = sampler;
  if (v ->> 'own_book', v ->> 'edited') is distinct from ('false', 'false') or v ->> 'days_since_start' is not null then
    raise exception 'sample book counted: %', v;
  end if;

  -- На следующий день и через неделю.
  insert into private.author_edit_days (user_id, day)
  select late, private.author_day(late, now() - interval '10 days') + n from generate_series(1, 7, 6) n;
  select l into v from json_array_elements(public.get_admin_leads()) l where (l ->> 'id')::uuid = late;
  if (v ->> 'back_next_day', v ->> 'back_week') is distinct from ('true', 'true') then
    raise exception 'return within a week: %', v;
  end if;

  -- Полночь посреди работы — тот же день автора.
  if private.author_day(late, '2027-01-10 20:30+00') <> private.author_day(late, '2027-01-10 21:30+00')
     or private.author_day(late, '2027-01-10 21:30+00') = private.author_day(late, '2027-01-11 09:00+00') then
    raise exception 'author day boundary is wrong';
  end if;

  if has_table_privilege('authenticated', 'private.author_edit_days', 'SELECT')
     or has_function_privilege('authenticated', 'private.note_author_edit_day()', 'EXECUTE')
     or has_function_privilege('anon', 'public.get_admin_leads()', 'EXECUTE') then
    raise exception 'unexpected privileges';
  end if;
end $$;

rollback;
