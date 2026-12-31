-- Проверка 20261231130000_scene_move.sql (B-75, B-77): перенос свободной сцены в рукопись и перенумерация глав
-- проходят целиком или не проходят совсем, повтор ничего не дублирует.
-- Запускать в изолированном окружении (npm run db:replay).
begin;

create temp table ctx (k text primary key, v uuid);
grant select on ctx to authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select v from pg_temp.ctx where k = p $$;
create function pg_temp.check_(p_case text, p_ok boolean) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'перенос сцены: %', p_case; end if;
end $$;
-- Сработавший отказ откатывает всё, что функция успела сделать.
create function pg_temp.error_of(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then return sqlstate;
end $$;
create function pg_temp.become(p text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(p), 'role', 'authenticated')::text, true)
$$;
create function pg_temp.scene(p text) returns uuid language plpgsql as $$
declare s uuid;
begin
  insert into public.draft_scenes (book_id, user_id, title, content, words)
  values (pg_temp.id('book'), pg_temp.id('owner'), p, '<p>Одинаковый текст</p>', 2) returning id into s;
  return s;
end $$;
create function pg_temp.insert_scene(p_scene uuid, p_chapter uuid, p_scene_at timestamptz default null) returns bigint language sql as $$
  select count(*) from public.insert_draft_scene(p_scene,
    coalesce(p_scene_at, (select updated_at from public.draft_scenes where id = p_scene), now()), p_chapter,
    (select updated_at from public.chapters where id = p_chapter),
    (select content from public.chapters where id = p_chapter) || '<p>Одинаковый текст</p>', 99)
$$;
create function pg_temp.book_state() returns text language sql as $$
  select string_agg(position || ':' || title, ', ' order by position, title) from public.chapters where book_id = pg_temp.id('book')
$$;

do $$
declare
  owner_ uuid := gen_random_uuid();
  other_ uuid := gen_random_uuid();
  reader_ uuid := gen_random_uuid();
  coauthor_ uuid := gen_random_uuid();
begin
  insert into auth.users (id, email, email_confirmed_at, created_at)
  select u, u || '@example.test', now(), now() from unnest(array[owner_, other_, reader_, coauthor_]) u;
  insert into ctx values ('owner', owner_), ('other', other_), ('reader', reader_), ('coauthor', coauthor_), ('book', gen_random_uuid()),
    ('c1', gen_random_uuid()), ('c2', gen_random_uuid()), ('new', gen_random_uuid());
  insert into public.books (id, user_id, title) values (pg_temp.id('book'), owner_, 'Книга');
  insert into public.book_collaborators (book_id, user_id, role) values (pg_temp.id('book'), reader_, 'viewer'), (pg_temp.id('book'), coauthor_, 'editor');
  insert into public.chapters (id, book_id, user_id, title, content, position) values
    (pg_temp.id('c1'), pg_temp.id('book'), owner_, 'Глава 1', '<p>Раз</p>', 0),
    (pg_temp.id('c2'), pg_temp.id('book'), owner_, 'Глава 2', '<p>Два</p>', 1);
end $$;

do $$ begin perform pg_temp.become('owner'); end $$;
set local role authenticated;

do $$
declare
  a uuid := pg_temp.scene('А');
  b uuid := pg_temp.scene('Б');
  c1 uuid := pg_temp.id('c1');
  positions jsonb := jsonb_build_array(jsonb_build_object('id', c1, 'position', 1), jsonb_build_object('id', pg_temp.id('c2'), 'position', 2));
  titles jsonb := jsonb_build_array(jsonb_build_object('id', c1, 'title', 'Глава 2'), jsonb_build_object('id', pg_temp.id('c2'), 'title', 'Глава 3'));
  before_ text;
  made public.chapters;
begin
  -- ── Вставка в главу ───────────────────────────────────────────────────────
  perform pg_temp.check_('сцена вставлена', pg_temp.insert_scene(a, c1) = 1);
  perform pg_temp.check_('вставленная сцена удалена', not exists (select 1 from public.draft_scenes where id = a));
  perform pg_temp.check_('повтор ничего не вставляет', pg_temp.insert_scene(a, c1) = 0);
  perform pg_temp.check_('текст в главе один раз', (select content from public.chapters where id = c1) = '<p>Раз</p><p>Одинаковый текст</p>');
  -- Другая сцена с тем же текстом — это другая сцена.
  perform pg_temp.check_('сцена с тем же текстом тоже вставлена', pg_temp.insert_scene(b, c1) = 1);
  perform pg_temp.check_('обе сцены в главе', (select content from public.chapters where id = c1) = '<p>Раз</p><p>Одинаковый текст</p><p>Одинаковый текст</p>');

  -- Сцену дописали после чтения: ни вставки, ни удаления.
  a := pg_temp.scene('В');
  perform pg_temp.check_('изменённая сцена не переносится', pg_temp.insert_scene(a, c1, now() - interval '1 day') = 0);
  perform pg_temp.check_('изменённая сцена и глава не тронуты', exists (select 1 from public.draft_scenes where id = a)
    and (select words from public.chapters where id = c1) = 99);
  -- Главу изменили после чтения: отказ, сцена на месте.
  perform pg_temp.check_('изменённая глава: отказ', pg_temp.error_of(format(
    'select public.insert_draft_scene(%L, %L, %L, %L, %L, 1)', a, (select updated_at from public.draft_scenes where id = a),
    c1, now() - interval '1 day', '<p>затёрли</p>')) = 'P0001');
  perform pg_temp.check_('после отказа сцена на месте', exists (select 1 from public.draft_scenes where id = a));

  -- ── Сцена становится главой ───────────────────────────────────────────────
  before_ := pg_temp.book_state();
  -- Сбой на последнем шаге (чужая глава в порядке) откатывает и главу, и удаление сцены.
  perform pg_temp.check_('сбой в порядке глав: отказ', pg_temp.error_of(format(
    'select public.convert_draft_scene(%L, %L, %L, %L, 2, 0, %L, %L)', a, (select updated_at from public.draft_scenes where id = a),
    pg_temp.id('new'), 'Глава 1', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'position', 1)), titles)) = '42501');
  perform pg_temp.check_('после сбоя всё по-прежнему', pg_temp.book_state() = before_ and exists (select 1 from public.draft_scenes where id = a));

  select * into made from public.convert_draft_scene(a, (select updated_at from public.draft_scenes where id = a),
    pg_temp.id('new'), 'Глава 1', 2, 0, positions, titles);
  perform pg_temp.check_('глава создана из текста сцены', made.id = pg_temp.id('new') and made.content = '<p>Одинаковый текст</p>'
    and made.words = 2 and made.user_id = pg_temp.id('owner'));
  perform pg_temp.check_('порядок и номера сдвинуты: ' || pg_temp.book_state(), pg_temp.book_state() = '0:Глава 1, 1:Глава 2, 2:Глава 3');
  perform pg_temp.check_('сцена удалена', not exists (select 1 from public.draft_scenes where id = a));
  perform pg_temp.check_('повтор не создаёт вторую главу', (select count(*) from public.convert_draft_scene(a, now(),
    gen_random_uuid(), 'Глава 1', 2, 0, positions, titles)) = 0);
  perform pg_temp.check_('глав по-прежнему три', (select count(*) from public.chapters where book_id = pg_temp.id('book')) = 3);

  -- ── Перенумерация ─────────────────────────────────────────────────────────
  perform public.rename_chapters('[]'::jsonb);
  perform pg_temp.check_('сбой в одной строке не меняет ни одной', pg_temp.error_of(format('select public.rename_chapters(%L)',
    jsonb_build_array(jsonb_build_object('id', c1, 'title', 'Глава 9'), jsonb_build_object('id', pg_temp.id('c2'), 'title', null)))) = '23502');
  perform pg_temp.check_('названия прежние', pg_temp.book_state() = '0:Глава 1, 1:Глава 2, 2:Глава 3');
  before_ := (select updated_at::text from public.chapters where id = c1);
  perform public.rename_chapters(titles);
  perform pg_temp.check_('прежнее название строку не трогает', (select updated_at::text from public.chapters where id = c1) = before_);

  -- Название, которое видел автор, уже сменил соавтор: не меняется ничего, а чужое название остаётся.
  update public.chapters set title = 'Глава 2. Буря' where id = c1;
  before_ := pg_temp.book_state();
  titles := jsonb_build_array(jsonb_build_object('id', c1, 'from', 'Глава 2', 'title', 'Глава 7'),
    jsonb_build_object('id', pg_temp.id('c2'), 'from', 'Глава 3', 'title', 'Глава 8'));
  perform pg_temp.check_('чужое новое название: отказ', pg_temp.error_of(format('select public.rename_chapters(%L)', titles)) = 'P0001');
  a := pg_temp.scene('Д');
  perform pg_temp.check_('перенос поверх чужого названия: отказ', pg_temp.error_of(format(
    'select public.convert_draft_scene(%L, %L, %L, %L, 2, 3, %L, %L)', a, (select updated_at from public.draft_scenes where id = a),
    gen_random_uuid(), 'Глава 9', '[]', titles)) = 'P0001');
  perform pg_temp.check_('после отказа всё по-прежнему', pg_temp.book_state() = before_ and exists (select 1 from public.draft_scenes where id = a));
  -- Повтор после потерянного ответа: новые названия уже стоят, это не чужая правка.
  titles := jsonb_build_array(jsonb_build_object('id', c1, 'from', 'Глава 2. Буря', 'title', 'Глава 7. Буря'));
  perform public.rename_chapters(titles);
  perform public.rename_chapters(titles);
  perform pg_temp.check_('повтор перенумерации проходит', (select title from public.chapters where id = c1) = 'Глава 7. Буря');

  -- ── Соавтор переносит сцену владельца ─────────────────────────────────────
  perform pg_temp.become('coauthor');
  select * into made from public.convert_draft_scene(a, (select updated_at from public.draft_scenes where id = a),
    gen_random_uuid(), 'Глава 4', 2, 3, '[]', '[]');
  perform pg_temp.check_('соавтор сделал главу из сцены владельца', made.content = '<p>Одинаковый текст</p>'
    and not exists (select 1 from public.draft_scenes where id = a));
  perform pg_temp.become('owner');
  a := pg_temp.scene('Е');
  perform pg_temp.become('coauthor');
  perform pg_temp.check_('соавтор вставил сцену владельца', pg_temp.insert_scene(a, c1) = 1);
  perform pg_temp.check_('после соавтора сцены нет', not exists (select 1 from public.draft_scenes where id = a));
  perform pg_temp.become('owner');

  perform pg_temp.scene('Г');
end $$;

-- ── Чужой и читатель ────────────────────────────────────────────────────────
do $$
declare
  who text;
  s uuid := (select id from public.draft_scenes where book_id = pg_temp.id('book'));
  at_ timestamptz := (select updated_at from public.draft_scenes where id = s);
  before_ text := pg_temp.book_state();
begin
  foreach who in array array['other', 'reader'] loop
    perform pg_temp.become(who);
    perform pg_temp.check_(who || ' не создаёт главу', not exists (
      select 1 from public.convert_draft_scene(s, at_, gen_random_uuid(), 'Х', 1, 0, '[]', '[]')));
    perform pg_temp.check_(who || ' не вставляет', not exists (
      select 1 from public.insert_draft_scene(s, at_, pg_temp.id('c1'), now(), 'Х', 1)));
    perform public.rename_chapters(jsonb_build_array(jsonb_build_object('id', pg_temp.id('c1'), 'title', 'Чужое')));
  end loop;
  perform pg_temp.become('owner');
  perform pg_temp.check_('чужие ничего не изменили', pg_temp.book_state() = before_ and exists (select 1 from public.draft_scenes where id = s));
end $$;

reset role;
do $$
declare f text;
begin
  foreach f in array array['public.insert_draft_scene(uuid, timestamptz, uuid, timestamptz, text, integer)',
    'public.convert_draft_scene(uuid, timestamptz, uuid, text, integer, integer, jsonb, jsonb)', 'public.rename_chapters(jsonb)'] loop
    perform pg_temp.check_('anon вызывает ' || f, not has_function_privilege('anon', f, 'EXECUTE'));
  end loop;
end $$;

rollback;
