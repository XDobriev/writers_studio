-- Проверка 20261217180000_trash_restore_hardening.sql (B-51 hardening):
-- p_require_anchor, старые снимки, повторный возврат, два снимка одной главы,
-- права редактора/владельца/читателя и reorder_chapters.
-- Запускать в изолированном окружении (npm run db:replay).
begin;

create or replace function pg_temp.act(p_uid uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

create or replace function pg_temp.fails(p_sql text, p_msg text default null) returns boolean
language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return p_msg is null or sqlerrm = p_msg;
end $$;

create or replace function pg_temp.chapter_order(p_book uuid) returns text[]
language sql as $$
  select coalesce(array_agg(title order by position asc, created_at asc, id asc), '{}'::text[])
    from public.chapters
   where book_id = p_book
$$;

create or replace function pg_temp.chapter_positions(p_book uuid) returns integer[]
language sql as $$
  select coalesce(array_agg(position order by position asc, created_at asc, id asc), '{}'::integer[])
    from public.chapters
   where book_id = p_book
$$;

do $$
declare
  o uuid := gen_random_uuid(); -- владелец
  e uuid := gen_random_uuid(); -- редактор
  v uuid := gen_random_uuid(); -- читатель
  s uuid := gen_random_uuid(); -- посторонний
  book uuid;
  c1 uuid;
  c2 uuid;
  c3 uuid;
  c4 uuid;
  tok_e text;
  tok_v text;
  snap1 uuid;
  snap2 uuid;
  got text[];
  pos integer[];
begin
  insert into auth.users (id, email) values
    (o, 'o-' || o || '@example.test'),
    (e, 'e-' || e || '@example.test'),
    (v, 'v-' || v || '@example.test'),
    (s, 's-' || s || '@example.test');
  insert into public.profiles (user_id, plan) values
    (o, 'lifetime'), (e, 'free'), (v, 'free'), (s, 'free')
  on conflict (user_id) do update set plan = excluded.plan;

  perform pg_temp.act(o);
  insert into public.books (user_id, title) values (o, 'Роман') returning id into book;
  insert into public.chapters (book_id, user_id, title, position) values (book, o, 'Глава 1', 0) returning id into c1;
  insert into public.chapters (book_id, user_id, title, position) values (book, o, 'Глава 2', 1) returning id into c2;
  insert into public.chapters (book_id, user_id, title, position) values (book, o, 'Глава 3', 2) returning id into c3;
  insert into public.chapters (book_id, user_id, title, position) values (book, o, 'Глава 4', 3) returning id into c4;

  tok_e := public.create_book_invitation(book, null, 'editor');
  tok_v := public.create_book_invitation(book, null, 'viewer');
  perform pg_temp.act(e);
  perform public.accept_book_invitation(tok_e);
  perform pg_temp.act(v);
  perform public.accept_book_invitation(tok_v);

  -- (1) p_require_anchor = true: редактор удалил обоих соседей (c1 и c3), пока владелец держал корзину открытой.
  --     Возврат c2 с p_require_anchor = true обязан вернуть anchor_missing, не сдвигать позиции и не удалять снимок.
  perform pg_temp.act(o);
  delete from public.chapters where id = c2;
  select id into snap1 from public.list_deleted_chapters(book) where chapter_id = c2;

  perform pg_temp.act(e);
  delete from public.chapters where id = c1;
  delete from public.chapters where id = c3;

  -- Права на 3-аргументную версию: читатель, посторонний и anon не проходят.
  perform pg_temp.act(v);
  if not pg_temp.fails(format('select public.restore_deleted_chapter(%L, null, true)', snap1), 'not_found') then
    raise exception '(1) читатель вызвал 3-аргументную restore_deleted_chapter';
  end if;
  perform pg_temp.act(s);
  if not pg_temp.fails(format('select public.restore_deleted_chapter(%L, null, true)', snap1), 'not_found') then
    raise exception '(1) посторонний вызвал 3-аргументную restore_deleted_chapter';
  end if;
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  if not pg_temp.fails(format('select public.restore_deleted_chapter(%L, null, true)', snap1)) then
    raise exception '(1) anon вызвал 3-аргументную restore_deleted_chapter';
  end if;

  perform pg_temp.act(o);
  if not pg_temp.fails(format('select public.restore_deleted_chapter(%L, null, true)', snap1), 'anchor_missing') then
    raise exception '(1) ожидалась ошибка anchor_missing при пропавших соседях';
  end if;
  reset role;
  if not exists (select 1 from public.deleted_chapters where id = snap1) then
    raise exception '(1) снимок исчез после отказа anchor_missing';
  end if;
  if pg_temp.chapter_order(book) <> array['Глава 4'] then
    raise exception '(1) отказ anchor_missing изменил главы: %', pg_temp.chapter_order(book);
  end if;

  -- После выбора места автором явная позиция 0 ставит c2 в начало.
  perform pg_temp.act(o);
  perform public.restore_deleted_chapter(snap1, 0);
  if pg_temp.chapter_order(book) <> array['Глава 2', 'Глава 4'] then
    raise exception '(1) явная позиция 0 дала %', pg_temp.chapter_order(book);
  end if;

  -- (2) Снимок до миграции 20261217120000 (без placement):
  --     p_require_anchor = true в непустой книге даёт anchor_missing;
  --     вызов старого клиента (1 аргумент) ставит в конец; в пустой книге p_require_anchor = true ставит на 0.
  select id into snap1 from public.list_deleted_chapters(book) where chapter_id = c1;
  reset role;
  update public.deleted_chapters set snapshot = snapshot - 'placement' where id = snap1;
  perform pg_temp.act(o);
  if not pg_temp.fails(format('select public.restore_deleted_chapter(%L, null, true)', snap1), 'anchor_missing') then
    raise exception '(2) старый снимок в непустой книге должен требовать место при p_require_anchor = true';
  end if;
  perform public.restore_deleted_chapter(snap1);
  got := pg_temp.chapter_order(book);
  if got <> array['Глава 2', 'Глава 4', 'Глава 1'] then
    raise exception '(2) старый снимок без p_position должен встать в конец: %', got;
  end if;

  -- В пустой книге старый снимок с p_require_anchor = true ставится на 0 без ошибки.
  delete from public.chapters where book_id = book;
  select id into snap1 from public.list_deleted_chapters(book) where chapter_id = c1 order by deleted_at desc limit 1;
  reset role;
  update public.deleted_chapters set snapshot = snapshot - 'placement' where id = snap1;
  perform pg_temp.act(o);
  perform public.restore_deleted_chapter(snap1, null, true);
  if pg_temp.chapter_order(book) <> array['Глава 1'] then
    raise exception '(2) в пустой книге старый снимок с p_require_anchor=true должен встать на 0: %', pg_temp.chapter_order(book);
  end if;

  -- (3) Повторные циклы «удалить → вернуть» (владелец и редактор по очереди) + reorder_chapters.
  select id into snap1 from public.list_deleted_chapters(book) where chapter_id = c2 order by deleted_at desc limit 1;
  perform public.restore_deleted_chapter(snap1, 1);
  select id into snap1 from public.list_deleted_chapters(book) where chapter_id = c4 order by deleted_at desc limit 1;
  perform public.restore_deleted_chapter(snap1, 2);
  -- Сейчас порядок: Глава 1 (0), Глава 2 (1), Глава 4 (2).
  perform pg_temp.act(e);
  delete from public.chapters where id = c2;
  select id into snap1 from public.list_deleted_chapters(book) where chapter_id = c2 order by deleted_at desc limit 1;
  perform pg_temp.act(o);
  perform public.restore_deleted_chapter(snap1, null, true);
  if pg_temp.chapter_order(book) <> array['Глава 1', 'Глава 2', 'Глава 4'] then
    raise exception '(3) повторный возврат сломал порядок: %', pg_temp.chapter_order(book);
  end if;
  -- Повторный вызов того же снимка — not_found.
  if not pg_temp.fails(format('select public.restore_deleted_chapter(%L, null, true)', snap1), 'not_found') then
    raise exception '(3) повторный возврат того же снимка не отклонён';
  end if;

  -- (4) Два снимка с одним chapter_id в корзине: первый возвращается, второй получает chapter_exists
  --     и не портит позиции остальных глав.
  reset role;
  -- Создаём второй снимок c2 вручную (имитация: удалили → пересоздали с тем же id → удалили снова).
  perform pg_temp.act(o);
  delete from public.chapters where id = c2;
  reset role;
  select id into snap1 from public.deleted_chapters where chapter_id = c2 order by deleted_at desc limit 1;
  insert into public.deleted_chapters (book_id, chapter_id, title, words, deleted_by, snapshot)
  select book_id, chapter_id, title, words, deleted_by, snapshot
    from public.deleted_chapters
   where id = snap1
  returning id into snap2;

  perform pg_temp.act(o);
  perform public.restore_deleted_chapter(snap1, null, true);
  pos := pg_temp.chapter_positions(book);
  perform pg_temp.act(e);
  if not pg_temp.fails(format('select public.restore_deleted_chapter(%L, null, true)', snap2), 'chapter_exists') then
    raise exception '(4) второй снимок той же главы не вернул chapter_exists';
  end if;
  if pg_temp.chapter_positions(book) <> pos then
    raise exception '(4) отказ chapter_exists сдвинул позиции: было %, стало %', pos, pg_temp.chapter_positions(book);
  end if;

  -- (5) reorder_chapters с новой блокировкой: редактор переставляет, читатель и посторонний получают unauthorized.
  perform pg_temp.act(e);
  perform public.reorder_chapters(jsonb_build_array(
    jsonb_build_object('id', c4, 'position', 0),
    jsonb_build_object('id', c1, 'position', 1),
    jsonb_build_object('id', c2, 'position', 2)
  ));
  if pg_temp.chapter_order(book) <> array['Глава 4', 'Глава 1', 'Глава 2'] then
    raise exception '(5) reorder_chapters редактора дал %', pg_temp.chapter_order(book);
  end if;
  perform pg_temp.act(v);
  if not pg_temp.fails(format(
    'select public.reorder_chapters(%L::jsonb)',
    jsonb_build_array(jsonb_build_object('id', c1, 'position', 0))::text
  ), 'unauthorized') then
    raise exception '(5) читатель смог вызвать reorder_chapters';
  end if;
end $$;

rollback;
