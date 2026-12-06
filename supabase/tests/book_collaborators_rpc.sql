-- Проверка 20261206200000_collaborators_rpc.sql (после book_collaborators.sql).
-- Запускать в изолированном окружении.
begin;

create or replace function pg_temp.act(p_uid uuid, p_email text default null) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated', 'email', p_email)::text, true);
  execute 'set local role authenticated';
end $$;

create or replace function pg_temp.fails(p_sql text) returns boolean
language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return true;
end $$;

do $$
declare
  o uuid := gen_random_uuid();
  e uuid := gen_random_uuid();
  v uuid := gen_random_uuid();
  s uuid := gen_random_uuid();
  book uuid; ch uuid; char_id uuid; nt1 uuid; nt2 uuid; ev1 uuid; usr uuid; tok_e text; tok_v text; n int; r int; op uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values
    (o, 'o-' || o || '@example.test'), (e, 'e-' || e || '@example.test'),
    (v, 'v-' || v || '@example.test'), (s, 's-' || s || '@example.test');
  insert into public.profiles (user_id) values (o), (e), (v), (s) on conflict (user_id) do nothing;

  perform pg_temp.act(o);
  insert into public.books (user_id, title) values (o, 'Книга') returning id into book;
  insert into public.chapters (book_id, user_id, title) values (book, o, 'Глава 1') returning id into ch;
  tok_e := public.create_book_invitation(book, null, 'editor');
  tok_v := public.create_book_invitation(book, null, 'viewer');
  perform pg_temp.act(e); perform public.accept_book_invitation(tok_e);
  perform pg_temp.act(v); perform public.accept_book_invitation(tok_v);

  -- редактор записывает прогресс; строки принадлежат владельцу
  perform pg_temp.act(e);
  r := public.record_writing_progress(book, current_date, 'chapter', ch, 120);
  if r <> 120 then raise exception 'editor progress returned %', r; end if;
  r := public.record_writing_progress_once(book, current_date, 'chapter', ch, 30, op);
  if r <> 150 then raise exception 'once first call returned %', r; end if;
  r := public.record_writing_progress_once(book, current_date, 'chapter', ch, 30, op);
  if r <> 150 then raise exception 'once repeated call changed total: %', r; end if;

  reset role;
  select count(*) into n from public.writing_daily_progress where book_id = book and user_id = o;
  if n <> 1 then raise exception 'progress rows for owner: %', n; end if;
  select count(*) into n from public.writing_daily_progress where book_id = book and user_id = e;
  if n <> 0 then raise exception 'progress rows leaked to editor: %', n; end if;
  select count(*) into n from public.writing_snapshots where book_id = book and user_id = o and written_words = 150;
  if n <> 1 then raise exception 'snapshot not owned by owner: %', n; end if;

  -- владелец видит статистику своей книги
  perform pg_temp.act(o);
  -- снимок книги при создании идёт по дате Москвы, прогресс — по current_date: ищем именно строку прогресса
  if (select count(*) from public.writing_snapshots where book_id = book and written_words = 150) <> 1 then
    raise exception 'owner does not see snapshots';
  end if;
  r := public.record_writing_progress(book, current_date, 'chapter', ch, 10);
  if r <> 160 then raise exception 'owner progress returned %', r; end if;

  -- читатель и посторонний писать прогресс не могут
  perform pg_temp.act(v);
  if not pg_temp.fails(format($q$ select public.record_writing_progress(%L, current_date, 'chapter', %L, 5) $q$, book, ch)) then
    raise exception 'viewer recorded progress';
  end if;
  perform pg_temp.act(s);
  if not pg_temp.fails(format($q$ select public.record_writing_progress(%L, current_date, 'chapter', %L, 5) $q$, book, ch)) then
    raise exception 'stranger recorded progress';
  end if;
  if not pg_temp.fails(format($q$ select public.record_writing_progress_once(%L, current_date, 'chapter', %L, 5, gen_random_uuid()) $q$, book, ch)) then
    raise exception 'stranger recorded progress once';
  end if;

  -- редактор не может записать прогресс в чужую главу другой книги
  perform pg_temp.act(e);
  if not pg_temp.fails(format($q$ select public.record_writing_progress(%L, current_date, 'chapter', %L, 5) $q$, book, gen_random_uuid())) then
    raise exception 'progress accepted for unknown chapter';
  end if;

  -- порядок заметок и событий: редактор может, читатель и посторонний нет
  perform pg_temp.act(o);
  insert into public.notes (book_id, user_id) values (book, o) returning id into nt1;
  insert into public.notes (book_id, user_id) values (book, o) returning id into nt2;
  insert into public.timeline_events (book_id, user_id) values (book, o) returning id into ev1;
  perform pg_temp.act(e);
  perform public.reorder_notes(jsonb_build_array(
    jsonb_build_object('id', nt1, 'position', 2), jsonb_build_object('id', nt2, 'position', 1)));
  perform public.reorder_timeline_events(jsonb_build_array(jsonb_build_object('id', ev1, 'position', 3)));
  perform pg_temp.act(v);
  if not pg_temp.fails(format($q$ select public.reorder_notes(jsonb_build_array(jsonb_build_object('id', %L, 'position', 9))) $q$, nt1)) then
    raise exception 'viewer reordered notes';
  end if;
  if not pg_temp.fails(format($q$ select public.reorder_timeline_events(jsonb_build_array(jsonb_build_object('id', %L, 'position', 9))) $q$, ev1)) then
    raise exception 'viewer reordered events';
  end if;
  perform pg_temp.act(s);
  if not pg_temp.fails(format($q$ select public.reorder_notes(jsonb_build_array(jsonb_build_object('id', %L, 'position', 9))) $q$, nt1)) then
    raise exception 'stranger reordered notes';
  end if;
  if not pg_temp.fails(format($q$ select public.reorder_timeline_events(jsonb_build_array(jsonb_build_object('id', %L, 'position', 9))) $q$, ev1)) then
    raise exception 'stranger reordered events';
  end if;

  -- автопривязка героя к главам редактором: строка chapter_characters получает автора-редактора
  perform pg_temp.act(o);
  update public.chapters set content = '<p>Здесь был Иван и никто другой.</p>' where id = ch;
  insert into public.characters (book_id, user_id, name) values (book, o, 'Иван') returning id into char_id;
  perform pg_temp.act(e);
  perform public.sync_character_chapters(char_id, book, array['Иван']);
  reset role;
  select user_id into usr from public.chapter_characters where character_id = char_id and chapter_id = ch;
  if usr is distinct from e then raise exception 'chapter_characters author is %', usr; end if;
  -- подставить чужой user_id при вставке нельзя: триггер ставит вызывающего
  perform pg_temp.act(e);
  insert into public.notes (book_id, user_id) values (book, o);
  reset role;
  if (select count(*) from public.notes where book_id = book and user_id = o) <> 2 then
    raise exception 'set_user_id did not rewrite author';
  end if;
end $$;

rollback;
