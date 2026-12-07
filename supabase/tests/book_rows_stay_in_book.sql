-- Редактор чужой книги не может сменить строке book_id и унести её в свою. Запускать в изолированном окружении.
begin;

create or replace function pg_temp.act(p_uid uuid, p_email text default null) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated', 'email', p_email)::text, true);
  execute 'set local role authenticated';
end $$;

do $$
declare
  o uuid := gen_random_uuid();
  e uuid := gen_random_uuid();
  book uuid; own uuid; tok text; t text; n int; ch uuid;
begin
  insert into auth.users (id, email) values (o, 'o-' || o || '@example.test'), (e, 'e-' || e || '@example.test');
  insert into public.profiles (user_id) values (o), (e) on conflict (user_id) do nothing;

  perform pg_temp.act(o);
  insert into public.books (user_id, title) values (o, 'Чужая') returning id into book;
  insert into public.chapters (book_id, user_id, title) values (book, o, 'Глава') returning id into ch;
  insert into public.characters (book_id, user_id, name) values (book, o, 'Герой');
  insert into public.notes (book_id, user_id, kind, text) values (book, o, 'idea', 'Заметка');
  insert into public.timeline_events (book_id, user_id, title) values (book, o, 'Событие');
  insert into public.draft_scenes (book_id, user_id, title) values (book, o, 'Сцена');
  insert into public.locations (book_id, user_id, name) values (book, o, 'Место');
  tok := public.create_book_invitation(book, null, 'editor');

  perform pg_temp.act(e, 'e-' || e || '@example.test');
  perform public.accept_book_invitation(tok);
  insert into public.books (user_id, title) values (e, 'Своя') returning id into own;

  foreach t in array array['chapters', 'characters', 'notes', 'timeline_events', 'draft_scenes', 'locations'] loop
    execute format('update public.%I set book_id = %L where book_id = %L', t, own, book);
    execute format('select count(*) from public.%I where book_id = %L', t, own) into n;
    if n <> 0 then raise exception 'editor moved % into own book', t; end if;
  end loop;

  -- обычная правка редактора по-прежнему проходит
  update public.chapters set title = 'Переименована' where id = ch;
  perform pg_temp.act(o);
  if not exists (select 1 from public.chapters where id = ch and book_id = book and title = 'Переименована') then
    raise exception 'editor can no longer edit the chapter';
  end if;

  -- триггер стоит на всех таблицах с book_id, которые редактор может менять
  execute 'reset role';
  select string_agg(c.relname, ', ') into t
    from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'book_id' and not a.attisdropped
   where c.relkind = 'r'
     and exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname
                  and p.cmd in ('UPDATE', 'ALL') and coalesce(p.qual, '') like '%can_edit_book%')
     and not exists (select 1 from pg_trigger g where g.tgrelid = c.oid and g.tgname = 'keep_user_id');
  if t is not null then raise exception 'no keep trigger on: %', t; end if;
end $$;

rollback;
