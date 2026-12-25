-- Восстановление книги из полного архива (src/lib/bookArchiveRestore.ts) проходит под правами автора:
-- свои id, порядок таблиц, запись истории с удалённой главой. Запускать в изолированном окружении.
begin;

create or replace function pg_temp.act(p_uid uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

do $$
declare
  u uuid := gen_random_uuid();
  b uuid := gen_random_uuid(); ch uuid := gen_random_uuid();
  a uuid := '00000000-0000-4000-8000-000000000001'; z uuid := 'f0000000-0000-4000-8000-000000000001'; c3 uuid := gen_random_uuid();
  rel uuid := gen_random_uuid(); lost uuid := gen_random_uuid(); l1 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid();
  r record;
begin
  insert into auth.users (id, email) values (u, 'u-' || u || '@example.test');
  insert into public.profiles (user_id) values (u) on conflict (user_id) do nothing;
  perform pg_temp.act(u);

  insert into public.books (id, user_id, title) values (b, u, 'Из архива');
  insert into public.chapters (id, book_id, user_id, title, content, words, status, synopsis, position)
    values (ch, b, u, 'Первая', '<p>Текст</p>', 1, 'done', 'О чём глава', 0);
  insert into public.draft_scenes (book_id, user_id, title, content, words, position) values (b, u, 'Сцена', '<p>Черновик</p>', 1, 0);
  -- Free: три героя одним запросом помещаются, четвёртый нет
  insert into public.characters (id, book_id, user_id, name, position) values (a, b, u, 'А', 0), (z, b, u, 'Я', 1), (c3, b, u, 'Третий', 2);
  begin
    insert into public.characters (book_id, user_id, name) values (b, u, 'Четвёртый');
    raise exception 'free limit let the fourth character in';
  exception when others then
    if sqlerrm <> 'plan_limit' then raise; end if;
  end;
  insert into public.chapter_characters (book_id, user_id, chapter_id, character_id, is_pov, auto_detected, manually_added)
    values (b, u, ch, a, true, false, true);
  insert into public.character_relationships (id, book_id, user_id, char_a_id, char_b_id, label_a, label_b, is_secret)
    values (rel, b, u, a, z, 'Друг', 'Враг', true);

  -- запись удалённой главы: встаёт на существующую и отвязывается, название остаётся прежним
  insert into public.character_relationship_events (id, book_id, user_id, relationship_id, chapter_id, chapter_title, label_a, label_b)
    values (lost, b, u, rel, ch, 'Удалённая глава', 'Попутчик', 'Попутчик');
  update public.character_relationship_events set chapter_id = null, chapter_title = 'Удалённая глава' where id = lost;
  insert into public.character_relationship_events (book_id, user_id, relationship_id, chapter_id, chapter_title, label_a, label_b)
    values (b, u, rel, ch, '', 'Друг', 'Друг');
  select chapter_id, chapter_title into r from public.character_relationship_events where id = lost;
  assert r.chapter_id is null and r.chapter_title = 'Удалённая глава', 'detached history lost its chapter title';
  assert (select count(*) from public.character_relationship_events where book_id = b) = 2, 'history rows are missing';

  insert into public.locations (id, book_id, user_id, name, type, size, x, y, position) values (l1, b, u, 'Город', 'city', 1.5, 0.2, 0.3, 0), (l2, b, u, 'Лес', 'forest', 1, null, null, 1);
  insert into public.location_connections (book_id, user_id, from_id, to_id, label, style) values (b, u, l1, l2, 'Тракт', 'road');
  insert into public.map_stamps (book_id, user_id, type, size, x, y) values (b, u, 'mountain', 1.2, 0.1, 0.9);
  insert into public.notes (book_id, user_id, chapter_id, kind, text, position, created_at) values (b, u, ch, 'idea', 'Заметка', 0, '2026-01-02T03:04:05Z');
  assert (select created_at from public.notes where book_id = b) = '2026-01-02T03:04:05Z'::timestamptz, 'note date changed';
  insert into public.timeline_events (book_id, user_id, chapter_id, title, type, era, position) values (b, u, ch, 'Событие', 'plot', '', 0);
  insert into public.encyclopedia_articles (book_id, user_id, title, aliases, category, body, match_lowercase)
    values (b, u, 'Синяя папка', '{"дело без номера"}', 'Улики', 'Описание', false);

  update public.books set daily_goal = 500, imported_words = 1, map_template = null, map_bg_url = null, cover = '' where id = b;
  assert (select words from public.books where id = b) = 1, 'book words were not recounted';
end $$;

rollback;
