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
  s text; p1 uuid; p2 uuid; l1 uuid; l2 uuid; own_ch uuid; own_p uuid; own_l uuid;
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
  insert into public.encyclopedia_articles (book_id, user_id, title) values (book, o, 'Статья');
  tok := public.create_book_invitation(book, null, 'editor');

  perform pg_temp.act(e, 'e-' || e || '@example.test');
  perform public.accept_book_invitation(tok);
  insert into public.books (user_id, title) values (e, 'Своя') returning id into own;

  foreach t in array array['chapters', 'characters', 'notes', 'timeline_events', 'draft_scenes', 'locations', 'encyclopedia_articles'] loop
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

  -- upsert с чужим book_id тоже оставляет строку на месте
  perform pg_temp.act(e, 'e-' || e || '@example.test');
  insert into public.chapters (id, book_id, user_id, title) values (ch, book, e, 'Upsert')
    on conflict (id) do update set book_id = own, title = excluded.title;
  perform pg_temp.act(o);
  if not exists (select 1 from public.chapters where id = ch and book_id = book) then
    raise exception 'upsert moved the chapter';
  end if;

  -- связи: родитель строки всегда из той же книги
  insert into public.characters (book_id, user_id, name) values (book, o, 'Первый') returning id into p1;
  insert into public.characters (book_id, user_id, name) values (book, o, 'Второй') returning id into p2;
  insert into public.locations (book_id, user_id, name) values (book, o, 'Порт') returning id into l1;
  insert into public.locations (book_id, user_id, name) values (book, o, 'Форт') returning id into l2;

  perform pg_temp.act(e, 'e-' || e || '@example.test');
  insert into public.chapters (book_id, user_id, title) values (own, e, 'Своя глава') returning id into own_ch;
  insert into public.characters (book_id, user_id, name) values (own, e, 'Свой герой') returning id into own_p;
  insert into public.locations (book_id, user_id, name) values (own, e, 'Своё место') returning id into own_l;

  -- в общей книге редактор связывает как раньше
  insert into public.chapter_characters (book_id, user_id, chapter_id, character_id) values (book, e, ch, p1);
  insert into public.character_relations (book_id, user_id, from_character_id, to_character_id) values (book, e, p1, p2);
  insert into public.location_connections (book_id, user_id, from_id, to_id) values (book, e, l1, l2);
  update public.notes set chapter_id = ch where book_id = book;
  update public.timeline_events set chapter_id = ch where book_id = book;

  foreach s in array array[
    format('update public.chapter_characters set chapter_id = %L where book_id = %L', own_ch, book),
    format('update public.chapter_characters set character_id = %L where book_id = %L', own_p, book),
    format('update public.character_relations set from_character_id = %L where book_id = %L', own_p, book),
    format('update public.character_relations set to_character_id = %L where book_id = %L', own_p, book),
    format('update public.location_connections set from_id = %L where book_id = %L', own_l, book),
    format('update public.location_connections set to_id = %L where book_id = %L', own_l, book),
    format('update public.notes set chapter_id = %L where book_id = %L', own_ch, book),
    format('update public.timeline_events set chapter_id = %L where book_id = %L', own_ch, book),
    -- строка в своей книге с чужими родителями заняла бы у владельца пару глава–герой
    format('insert into public.chapter_characters (book_id, user_id, chapter_id, character_id) values (%L, %L, %L, %L)', own, e, ch, p2)
  ] loop
    begin
      execute s;
      raise exception 'allowed across books: %', s;
    exception when insufficient_privilege then null;
    end;
  end loop;

  -- удалённая глава — это ошибка внешнего ключа, а не прав: по ней офлайн-очередь
  -- отвязывает главу и отправляет заметку заново (offlineSync.sendOrDrop)
  foreach s in array array[
    format('insert into public.notes (book_id, user_id, kind, text, chapter_id) values (%L, %L, ''idea'', ''x'', %L)', book, e, gen_random_uuid()),
    format('insert into public.timeline_events (book_id, user_id, title, chapter_id) values (%L, %L, ''x'', %L)', book, e, gen_random_uuid()),
    format('update public.timeline_events set chapter_id = %L where book_id = %L', gen_random_uuid(), book)
  ] loop
    begin
      execute s;
      raise exception 'missing parent accepted: %', s;
    exception when foreign_key_violation then null;
    end;
  end loop;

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
