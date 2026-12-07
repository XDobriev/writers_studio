-- Проверка 20261207150000_collaborators_character_links.sql (после book_collaborators*.sql).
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
  book uuid; ch uuid; ch2 uuid; ivan uuid; tok_e text; tok_v text; n int;
begin
  insert into auth.users (id, email) values
    (o, 'o-' || o || '@example.test'), (e, 'e-' || e || '@example.test'),
    (v, 'v-' || v || '@example.test'), (s, 's-' || s || '@example.test');
  insert into public.profiles (user_id) values (o), (e), (v), (s) on conflict (user_id) do nothing;

  perform pg_temp.act(o);
  insert into public.books (user_id, title) values (o, 'Книга') returning id into book;
  insert into public.chapters (book_id, user_id, title, content)
    values (book, o, 'Глава 1', '<p>Иван вошёл в дом.</p>') returning id into ch;
  insert into public.chapters (book_id, user_id, title, content)
    values (book, o, 'Глава 2', '<p>Тишина.</p>') returning id into ch2;
  insert into public.characters (book_id, user_id, name) values (book, o, 'Иван') returning id into ivan;
  tok_e := public.create_book_invitation(book, null, 'editor');
  tok_v := public.create_book_invitation(book, null, 'viewer');
  perform pg_temp.act(e); perform public.accept_book_invitation(tok_e);
  perform pg_temp.act(v); perform public.accept_book_invitation(tok_v);

  -- редактор назначает POV и ручную связь в чужой книге
  perform pg_temp.act(e);
  perform public.change_chapter_character_links(array[ch2], ivan, 'pov', true);
  perform public.change_chapter_character_links(array[ch], ivan, 'manual', true);
  reset role;
  select count(*) into n from public.chapter_characters
   where character_id = ivan and ((chapter_id = ch2 and is_pov) or (chapter_id = ch and manually_added));
  if n <> 2 then raise exception 'editor links not created: %', n; end if;

  -- редактор снимает POV: связь исчезает
  perform pg_temp.act(e);
  perform public.change_chapter_character_links(array[ch2], ivan, 'pov', false);
  reset role;
  if exists (select 1 from public.chapter_characters where character_id = ivan and chapter_id = ch2) then
    raise exception 'POV row not removed';
  end if;

  -- автоопределение по тексту работает для редактора
  perform pg_temp.act(e);
  perform public.sync_character_chapters(ivan, book, array['Иван']);
  reset role;
  if not exists (select 1 from public.chapter_characters
                  where character_id = ivan and chapter_id = ch and auto_detected) then
    raise exception 'editor sync did not detect mention';
  end if;

  -- читатель и посторонний ничего не меняют
  perform pg_temp.act(v);
  if not pg_temp.fails(format($q$ select public.change_chapter_character_links(array[%L]::uuid[], %L, 'pov', true) $q$, ch2, ivan)) then
    raise exception 'viewer changed POV';
  end if;
  perform public.sync_character_chapters(ivan, book, array['Тишина']);
  perform pg_temp.act(s);
  if not pg_temp.fails(format($q$ select public.change_chapter_character_links(array[%L]::uuid[], %L, 'pov', true) $q$, ch2, ivan)) then
    raise exception 'stranger changed POV';
  end if;
  perform public.sync_character_chapters(ivan, book, array['Тишина']);
  reset role;
  select count(*) into n from public.chapter_characters where character_id = ivan;
  if n <> 1 then raise exception 'viewer/stranger sync changed links: %', n; end if;
  if not exists (select 1 from public.chapter_characters
                  where character_id = ivan and chapter_id = ch and auto_detected) then
    raise exception 'viewer/stranger sync dropped detected mention';
  end if;
end $$;

rollback;
