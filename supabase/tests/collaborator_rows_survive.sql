-- Соавтор ведёт историю отношений в чужой книге, а после удаления его аккаунта всё написанное
-- им остаётся у владельца. Запускать в изолированном окружении.
begin;

create or replace function pg_temp.act(p_uid uuid, p_email text default null) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated', 'email', p_email)::text, true);
  execute 'set local role authenticated';
end $$;

-- Сколько строк каждой таблицы относится к книге и сколько из них числится за человеком.
create or replace function pg_temp.rows_of(p_book uuid, p_uid uuid default null) returns text
language plpgsql as $$
declare t text; n int; res text := '';
begin
  foreach t in array array[
    'chapters', 'characters', 'chapter_characters', 'character_relations', 'character_relationships',
    'character_relationship_events', 'timeline_events', 'locations', 'location_connections',
    'map_stamps', 'notes', 'draft_scenes', 'encyclopedia_articles'
  ] loop
    execute format('select count(*) from public.%I where book_id = $1 and ($2 is null or user_id = $2)', t)
      into n using p_book, p_uid;
    res := res || t || '=' || n || ' ';
  end loop;
  select count(*) into n from public.chapter_versions v join public.chapters c on c.id = v.chapter_id
   where c.book_id = p_book and (p_uid is null or v.user_id = p_uid);
  return res || 'chapter_versions=' || n;
end $$;

do $$
declare
  o uuid := gen_random_uuid();
  e uuid := gen_random_uuid();
  mail text;
  old_date timestamptz := '2020-01-01';
  other_ch uuid; o2 uuid := gen_random_uuid(); e2 uuid := gen_random_uuid();
  book uuid; own uuid; copy uuid; tok text; before text; after text; label text;
  o_ch uuid; e_ch uuid; p1 uuid; p2 uuid; l1 uuid; l2 uuid; rel uuid;
begin
  mail := 'e-' || e || '@example.test';
  insert into auth.users (id, email) values (o, 'o-' || o || '@example.test'), (e, mail);
  insert into public.profiles (user_id) values (o), (e) on conflict (user_id) do nothing;
  update public.profiles set plan = 'lifetime' where user_id = o;

  perform pg_temp.act(o);
  insert into public.books (user_id, title) values (o, 'Общая') returning id into book;
  insert into public.chapters (book_id, user_id, title, position) values (book, o, 'Глава владельца', 0) returning id into o_ch;
  insert into public.characters (book_id, user_id, name) values (book, o, 'Первый') returning id into p1;
  insert into public.characters (book_id, user_id, name) values (book, o, 'Второй') returning id into p2;
  insert into public.character_relationships (book_id, user_id, char_a_id, char_b_id, label_a, label_b)
    values (book, o, least(p1::text, p2::text)::uuid, greatest(p1::text, p2::text)::uuid, 'друг', 'друг')
    returning id into rel;
  tok := public.create_book_invitation(book, null, 'editor');

  perform pg_temp.act(e, mail);
  perform public.accept_book_invitation(tok);
  insert into public.books (user_id, title) values (e, 'Своя') returning id into own;
  insert into public.chapters (book_id, user_id, title) values (own, e, 'Своя глава');
  insert into public.chapters (book_id, user_id, title, position, updated_at) values (book, e, 'Глава соавтора', 1, old_date) returning id into e_ch;

  -- соавтор отмечает изменение отношений на главе владельца, владелец — на главе соавтора
  insert into public.character_relationship_events (book_id, user_id, relationship_id, chapter_id, label_a, label_b)
    values (book, e, rel, o_ch, 'соперник', 'соперник');
  perform pg_temp.act(o);
  insert into public.character_relationship_events (book_id, user_id, relationship_id, chapter_id, label_a, label_b)
    values (book, o, rel, e_ch, 'враг', 'враг');

  -- продолжение книги берёт последнее состояние, даже если главу создал соавтор
  insert into public.books (user_id, title) values (o, 'Продолжение') returning id into copy;
  perform public.duplicate_book_content(book, copy, true, false, false, false);
  select label_a into label from public.character_relationships where book_id = copy;
  if label is distinct from 'враг' then raise exception 'copy lost the latest relationship state: %', label; end if;

  perform pg_temp.act(e, mail);
  insert into public.characters (book_id, user_id, name) values (book, e, 'Герой соавтора');
  insert into public.chapter_characters (book_id, user_id, chapter_id, character_id) values (book, e, e_ch, p1);
  insert into public.character_relations (book_id, user_id, from_character_id, to_character_id) values (book, e, p1, p2);
  insert into public.timeline_events (book_id, user_id, title, chapter_id) values (book, e, 'Событие', e_ch);
  insert into public.locations (book_id, user_id, name) values (book, e, 'Порт') returning id into l1;
  insert into public.locations (book_id, user_id, name) values (book, e, 'Форт') returning id into l2;
  insert into public.location_connections (book_id, user_id, from_id, to_id) values (book, e, l1, l2);
  insert into public.map_stamps (book_id, user_id, type, x, y) values (book, e, 'tree', 0.5, 0.5);
  insert into public.notes (book_id, user_id, kind, text) values (book, e, 'idea', 'Заметка соавтора');
  insert into public.encyclopedia_articles (book_id, user_id, title) values (book, e, 'Статья соавтора');
  insert into public.draft_scenes (book_id, user_id, title, updated_at) values (book, e, 'Сцена соавтора', old_date);
  insert into public.chapter_versions (chapter_id, user_id, content, trigger) values (e_ch, e, 'черновик', 'manual');
  insert into public.chapter_versions (chapter_id, user_id, content, trigger) values (o_ch, e, 'правка', 'manual');

  -- обычной правкой автора строки не сменить
  update public.chapters set user_id = e where id = o_ch;
  if not exists (select 1 from public.chapters where id = o_ch and user_id = o) then
    raise exception 'editor took over a row';
  end if;

  execute 'reset role';
  -- до 20261208001000 главу можно было перенести в другую книгу: такая запись истории не должна мешать удалению
  insert into public.chapters (book_id, user_id, title) values (copy, o, 'Уехавшая глава') returning id into other_ch;
  alter table public.character_relationship_events disable trigger relationship_event_chapter_title;
  insert into public.character_relationship_events (book_id, user_id, relationship_id, chapter_id)
    values (book, e, rel, other_ch);
  alter table public.character_relationship_events enable trigger relationship_event_chapter_title;
  before := pg_temp.rows_of(book);
  -- лимиты бесплатного тарифа не должны мешать передаче
  update public.profiles set plan = 'free' where user_id = o;

  -- новая таблица с содержимым книги не должна остаться вне передачи
  select string_agg(c.table_name, ', ') into label
    from information_schema.columns c
    join information_schema.columns u on u.table_schema = c.table_schema and u.table_name = c.table_name and u.column_name = 'user_id'
   where c.table_schema = 'public' and c.column_name = 'book_id'
     -- участие уходит вместе с человеком; замысел и статистика всегда числятся за владельцем
     and c.table_name not in ('book_collaborators', 'book_plans', 'writing_snapshots', 'writing_daily_progress')
     and position('''' || c.table_name || '''' in pg_get_functiondef('private.hand_rows_to_book_owner()'::regprocedure)) = 0;
  if label is not null then raise exception 'rows of these tables are not handed over: %', label; end if;

  -- так аккаунт удаляет служба входа
  set local role supabase_auth_admin;
  delete from auth.users where id = e;
  reset role;

  after := pg_temp.rows_of(book);
  if after <> before then raise exception 'rows lost with the account: before [%] after [%]', before, after; end if;
  if pg_temp.rows_of(book, o) <> before then raise exception 'rows not handed to the owner: %', pg_temp.rows_of(book, o); end if;
  -- передача — не правка: по updated_at автосохранение распознаёт конфликты
  if exists (select 1 from public.chapters where id = e_ch and updated_at <> old_date)
     or exists (select 1 from public.draft_scenes where book_id = book and updated_at <> old_date) then
    raise exception 'handover changed updated_at';
  end if;
  if exists (select 1 from public.books where id = own) then raise exception 'own book of the deleted user survived'; end if;

  -- удаление самого владельца по-прежнему стирает его книги целиком
  set local role supabase_auth_admin;
  delete from auth.users where id = o;
  reset role;
  if exists (select 1 from public.books where id = book) or exists (select 1 from public.chapters where book_id = book) then
    raise exception 'owner data survived';
  end if;

  -- владелец и соавтор удаляются одним запросом
  perform set_config('request.jwt.claims', '', true); -- иначе автором вставок станет удалённый выше
  insert into auth.users (id, email) values (o2, 'o-' || o2 || '@example.test'), (e2, 'e-' || e2 || '@example.test');
  insert into public.books (user_id, title) values (o2, 'Общая') returning id into book;
  insert into public.chapters (book_id, user_id, title) values (book, e2, 'Глава') returning id into e_ch;
  insert into public.chapter_versions (chapter_id, user_id, content, trigger) values (e_ch, e2, 'текст', 'manual');
  set local role supabase_auth_admin;
  delete from auth.users where id in (o2, e2);
  reset role;
  if exists (select 1 from public.books where id = book) then raise exception 'owner data survived'; end if;
end $$;

rollback;
