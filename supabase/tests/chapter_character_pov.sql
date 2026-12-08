-- Правила change_chapter_character_links: POV и участие в сцене независимы, а смена рассказчика
-- по устаревшему выбору отклоняется. Права соавторов проверяет book_collaborators_links.sql.
-- Запускать в изолированном окружении.
begin;

do $$
declare
  o uuid := gen_random_uuid();
  book uuid; ch uuid; anna uuid; clara uuid; denis uuid; code text;
  -- связи главы в виде «Имя:pov:manual», по алфавиту
  state text;
begin
  insert into auth.users (id, email) values (o, 'o-' || o || '@example.test');
  insert into public.profiles (user_id) values (o) on conflict (user_id) do nothing;

  perform set_config('request.jwt.claims', json_build_object('sub', o, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.books (user_id, title) values (o, 'Книга') returning id into book;
  insert into public.chapters (book_id, user_id, title, content) values (book, o, 'Глава', '') returning id into ch;
  insert into public.characters (book_id, user_id, name) values (book, o, 'Анна') returning id into anna;
  insert into public.characters (book_id, user_id, name) values (book, o, 'Клара') returning id into clara;
  insert into public.characters (book_id, user_id, name) values (book, o, 'Денис') returning id into denis;

  -- Анна участвует вручную и рассказывает; рассказчиком становится Клара.
  perform public.change_chapter_character_links(array[ch], anna, 'manual', true);
  perform public.change_chapter_character_links(array[ch], anna, 'pov', true);
  perform public.change_chapter_character_links(array[ch], clara, 'pov', true, false, anna);
  -- повтор того же запроса (оборванный ответ) не ошибка
  perform public.change_chapter_character_links(array[ch], clara, 'pov', true, false, anna);

  select string_agg(c.name || ':' || l.is_pov::int || ':' || l.manually_added::int, ',' order by c.name) into state
    from public.chapter_characters l join public.characters c on c.id = l.character_id where l.chapter_id = ch;
  if state is distinct from 'Анна:0:1,Клара:1:0' then raise exception 'POV change: %', state; end if;

  -- выбор сделан, пока рассказчиком была Анна, а им уже Клара: отказ без изменений
  begin
    perform public.change_chapter_character_links(array[ch], denis, 'pov', true, false, anna);
    raise exception 'stale POV change accepted';
  exception when sqlstate '40001' then null;
  end;
  if exists (select 1 from public.chapter_characters where chapter_id = ch and character_id = denis) then
    raise exception 'stale POV change left a row';
  end if;

  -- снятие участия не трогает POV, снятие POV не трогает участие
  perform public.change_chapter_character_links(array[ch], clara, 'manual', true);
  perform public.change_chapter_character_links(array[ch], clara, 'manual', false);
  select string_agg(c.name || ':' || l.is_pov::int || ':' || l.manually_added::int, ',' order by c.name) into state
    from public.chapter_characters l join public.characters c on c.id = l.character_id where l.chapter_id = ch;
  if state is distinct from 'Анна:0:1,Клара:1:0' then raise exception 'manual removal touched POV: %', state; end if;

  -- «заменить всех»: прежний рассказчик без других оснований из сцены уходит
  perform public.change_chapter_character_links(array[ch], anna, 'pov', true, true);
  select string_agg(c.name || ':' || l.is_pov::int || ':' || l.manually_added::int, ',' order by c.name) into state
    from public.chapter_characters l join public.characters c on c.id = l.character_id where l.chapter_id = ch;
  if state is distinct from 'Анна:1:1' then raise exception 'replace all: %', state; end if;

  perform public.change_chapter_character_links(array[ch], anna, 'pov', false);
  select string_agg(c.name || ':' || l.is_pov::int || ':' || l.manually_added::int, ',' order by c.name) into state
    from public.chapter_characters l join public.characters c on c.id = l.character_id where l.chapter_id = ch;
  if state is distinct from 'Анна:0:1' then raise exception 'POV removal touched membership: %', state; end if;
end $$;

rollback;
