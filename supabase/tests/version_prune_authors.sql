-- Проверка 20261223130000_version_prune_authors.sql (L-43): автокопии соавтора не вытесняют
-- копии владельца. Запускать в изолированном окружении.
begin;

-- Свежая книга владельца с редактором и одной главой.
create or replace function pg_temp.make_book(p_plan text, out o uuid, out e uuid, out ch uuid)
language plpgsql as $$
declare
  book uuid;
begin
  perform set_config('request.jwt.claims', '', true);
  o := gen_random_uuid();
  e := gen_random_uuid();
  insert into auth.users (id, email) values
    (o, 'o-' || o || '@example.test'), (e, 'e-' || e || '@example.test');
  insert into public.profiles (user_id) values (o), (e) on conflict (user_id) do nothing;
  update public.profiles set plan = p_plan, plan_expires_at = null, trial_ends_at = null
   where user_id = o;
  insert into public.books (user_id, title) values (o, 'Книга') returning id into book;
  insert into public.book_collaborators (book_id, user_id, role) values (book, e, 'editor');
  insert into public.chapters (book_id, user_id, title) values (book, o, 'Глава') returning id into ch;
end $$;

-- Автокопия задним числом, минуя права: подготовка истории.
create or replace function pg_temp.seed(p_ch uuid, p_uid uuid, p_text text, p_age interval) returns void
language plpgsql as $$
begin
  insert into public.chapter_versions (chapter_id, user_id, content, trigger, label, created_at)
  values (p_ch, p_uid, p_text, 'timer', 'seed', now() - p_age);
  update public.chapter_versions set label = null where chapter_id = p_ch and label = 'seed';
end $$;

-- Автокопия так, как её шлёт приложение: под правами автора, дата серверная.
-- Внутри одной транзакции now() не идёт, поэтому каждую следующую копию сдвигаем в прошлое
-- на порядок вставки.
create or replace function pg_temp.save(p_ch uuid, p_uid uuid, p_text text, p_back interval) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  insert into public.chapter_versions (chapter_id, user_id, content, trigger)
  values (p_ch, p_uid, p_text, 'timer');
  execute 'reset role';
  update public.chapter_versions set created_at = now() - p_back
   where chapter_id = p_ch and created_at = now();
  perform set_config('request.jwt.claims', '', true);
end $$;

create or replace function pg_temp.texts(p_ch uuid, p_uid uuid) returns text
language sql as $$
  select coalesce(string_agg(content, ',' order by created_at desc), '')
    from public.chapter_versions
   where chapter_id = p_ch and user_id = p_uid and label is null
$$;

do $$
declare
  b record;
  i int;
  errors text := '';
  n_owner int;
  n_editor int;
begin
  -- 1. Бесплатная книга: 15 сохранений редактора не трогают копии владельца.
  select * into b from pg_temp.make_book('free');
  for i in 1..5 loop
    perform pg_temp.seed(b.ch, b.o, 'владелец ' || i, make_interval(days => i));
  end loop;
  for i in 1..15 loop
    perform pg_temp.save(b.ch, b.e, 'редактор ' || i, make_interval(secs => 100 - i));
  end loop;
  select count(*) filter (where user_id = b.o), count(*) filter (where user_id = b.e)
    into n_owner, n_editor from public.chapter_versions where chapter_id = b.ch;
  if n_owner <> 5 or n_editor <> 10 then
    errors := errors || format(E'\n  бесплатная: у владельца %s из 5, у редактора %s (ждали 10)', n_owner, n_editor);
  end if;

  -- 2. Платная: сохранение редактора не убирает давние копии владельца.
  select * into b from pg_temp.make_book('lifetime');
  for i in 1..5 loop
    perform pg_temp.seed(b.ch, b.o, 'владелец ' || i, make_interval(days => 40 + i));
  end loop;
  perform pg_temp.save(b.ch, b.e, 'переписано', interval '1 second');
  if pg_temp.texts(b.ch, b.o) <> 'владелец 1,владелец 2,владелец 3,владелец 4,владелец 5' then
    errors := errors || E'\n  платная, пишет редактор: у владельца остались ' || pg_temp.texts(b.ch, b.o);
  end if;

  -- 3. Платная: сохранение владельца оставляет три его последние копии любого возраста
  --    и убирает давние копии редактора.
  perform pg_temp.seed(b.ch, b.e, 'старое редактора', interval '50 days');
  perform pg_temp.save(b.ch, b.o, 'новое', interval '0');
  if pg_temp.texts(b.ch, b.o) <> 'новое,владелец 1,владелец 2' then
    errors := errors || E'\n  платная, пишет владелец: у него остались ' || pg_temp.texts(b.ch, b.o);
  end if;
  if pg_temp.texts(b.ch, b.e) <> 'переписано' then
    errors := errors || E'\n  платная, пишет владелец: у редактора остались ' || pg_temp.texts(b.ch, b.e);
  end if;

  -- 4. Отсев повторов: копия редактора не заменяет собой копию владельца.
  select * into b from pg_temp.make_book('free');
  perform pg_temp.save(b.ch, b.e, 'текст', interval '30 seconds');
  perform pg_temp.save(b.ch, b.o, 'текст', interval '20 seconds');
  if pg_temp.texts(b.ch, b.o) <> 'текст' then
    errors := errors || E'\n  повтор: копия владельца не создана после такой же копии редактора';
  end if;
  -- А повтор за владельцем и за самим собой по-прежнему отсеивается.
  perform pg_temp.save(b.ch, b.e, 'текст', interval '10 seconds');
  perform pg_temp.save(b.ch, b.o, 'текст', interval '5 seconds');
  select count(*) into n_owner from public.chapter_versions where chapter_id = b.ch;
  if n_owner <> 2 then
    errors := errors || format(E'\n  повтор: копий %s, ждали 2', n_owner);
  end if;

  if errors <> '' then
    raise exception 'копии соавтора вытесняют копии владельца:%', errors;
  end if;
end $$;

-- Соавтор засорил копии, его аккаунт удалён: копии переходят владельцу, но своими не становятся.
create or replace function pg_temp.as_user(p_uid uuid, p_sql text) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  execute p_sql;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end $$;

create or replace function pg_temp.real_copies(p_ch uuid) returns int
language sql as $$
  select count(*)::int from public.chapter_versions
   where chapter_id = p_ch and label is null and content like 'владелец%'
$$;

do $$
declare
  b record;
  i int;
  plan text;
  trashed boolean;
  old_snapshot boolean;
  snap uuid;
  want int;
  got int;
  errors text := '';
begin
  foreach plan in array array['free', 'lifetime'] loop
    foreach trashed in array array[false, true] loop
      select * into b from pg_temp.make_book(plan);
      for i in 1..10 loop
        perform pg_temp.seed(b.ch, b.o, 'владелец ' || i, make_interval(days => 40 + i));
      end loop;
      for i in 1..10 loop
        perform pg_temp.save(b.ch, b.e, 'мусор ' || i, make_interval(secs => 100 - i));
      end loop;

      if trashed then
        perform pg_temp.as_user(b.e, format('delete from public.chapters where id = %L', b.ch));
        delete from auth.users where id = b.e;
        select id into snap from public.deleted_chapters where chapter_id = b.ch;
        perform pg_temp.as_user(b.o, format('select public.restore_deleted_chapter(%L)', snap));
        -- Платная книга: все копии владельца старше 30 дней, остаются три последние.
        want := case plan when 'free' then 10 else 3 end;
      else
        delete from auth.users where id = b.e;
        perform pg_temp.save(b.ch, b.o, 'владелец новое', interval '0');
        -- Новая копия и ещё девять (бесплатная) или две (платная).
        want := case plan when 'free' then 10 else 3 end;
      end if;

      got := pg_temp.real_copies(b.ch);
      if got <> want then
        errors := errors || format(E'\n  %s, %s: настоящих копий владельца %s, ждали %s', plan,
          case when trashed then 'восстановление после удаления аккаунта' else 'удаление аккаунта' end,
          got, want);
      end if;
    end loop;
  end loop;

  -- Глава, попавшая в корзину до миграции: в снимке версий нового поля нет.
  select * into b from pg_temp.make_book('free');
  perform pg_temp.seed(b.ch, b.o, 'владелец 1', interval '1 day');
  perform pg_temp.save(b.ch, b.e, 'редактор 1', interval '1 second');
  perform pg_temp.as_user(b.o, format('delete from public.chapters where id = %L', b.ch));
  update public.deleted_chapters d
     set snapshot = jsonb_set(d.snapshot, '{versions}',
           (select jsonb_agg(x - 'from_coauthor') from jsonb_array_elements(d.snapshot -> 'versions') x))
   where d.chapter_id = b.ch
  returning d.id into snap;
  perform pg_temp.as_user(b.o, format('select public.restore_deleted_chapter(%L)', snap));
  select count(*) into got from public.chapter_versions where chapter_id = b.ch;
  if got <> 2 then
    errors := errors || format(E'\n  старый снимок корзины: восстановлено копий %s из 2', got);
  end if;

  if errors <> '' then
    raise exception 'копии ушедшего соавтора вытесняют копии владельца:%', errors;
  end if;
end $$;

rollback;
