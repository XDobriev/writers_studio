-- Проверка 20261217120000_trash_restore_position.sql (B-51): возврат главы из корзины на прежнее место.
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

do $$
declare
  o uuid := gen_random_uuid();
  s uuid := gen_random_uuid();
  book uuid;
  c1 uuid;
  c2 uuid;
  c3 uuid;
  c4 uuid;
  ep uuid;
  pr uuid;
  snap uuid;
  r record;
  got text[];
begin
  insert into auth.users (id, email) values
    (o, 'o-' || o || '@example.test'),
    (s, 's-' || s || '@example.test');
  insert into public.profiles (user_id, plan) values (o, 'lifetime'), (s, 'free')
  on conflict (user_id) do update set plan = excluded.plan;

  perform pg_temp.act(o);
  insert into public.books (user_id, title) values (o, 'Роман') returning id into book;
  insert into public.chapters (book_id, user_id, title, position) values (book, o, 'Глава 1', 0) returning id into c1;
  insert into public.chapters (book_id, user_id, title, position) values (book, o, 'Глава 2', 1) returning id into c2;
  insert into public.chapters (book_id, user_id, title, position) values (book, o, 'Глава 3', 2) returning id into c3;
  insert into public.chapters (book_id, user_id, title, position) values (book, o, 'Глава 4', 3) returning id into c4;
  insert into public.chapters (book_id, user_id, title, position) values (book, o, 'Эпилог',  4) returning id into ep;

  -- (1) Базовый сценарий B-51: убрать 4-ю при эпилоге после неё и вернуть → 1, 2, 3, 4, Эпилог.
  delete from public.chapters where id = c4;
  select * into r from public.list_deleted_chapters(book) where chapter_id = c4;
  if r.prev_chapter_id <> c3 or r.next_chapter_id <> ep then
    raise exception '(1) неверные соседи в list_deleted_chapters: prev=%, next=%', r.prev_chapter_id, r.next_chapter_id;
  end if;
  perform public.restore_deleted_chapter(r.id);
  got := pg_temp.chapter_order(book);
  if got <> array['Глава 1', 'Глава 2', 'Глава 3', 'Глава 4', 'Эпилог'] then
    raise exception '(1) ожидался прежний порядок, получено %', got;
  end if;

  -- (2) После удаления порядок меняли (переставили 1 и 2, сжали позиции 0..3):
  --     4-я возвращается между 3-й и Эпилогом.
  delete from public.chapters where id = c4;
  perform public.reorder_chapters(jsonb_build_array(
    jsonb_build_object('id', c2, 'position', 0),
    jsonb_build_object('id', c1, 'position', 1),
    jsonb_build_object('id', c3, 'position', 2),
    jsonb_build_object('id', ep, 'position', 3)
  ));
  select id into snap from public.list_deleted_chapters(book) where chapter_id = c4;
  perform public.restore_deleted_chapter(snap);
  got := pg_temp.chapter_order(book);
  if got <> array['Глава 2', 'Глава 1', 'Глава 3', 'Глава 4', 'Эпилог'] then
    raise exception '(2) после перестановки неверное место: %', got;
  end if;

  -- Вернём 1 и 2 на места для следующих проверок.
  perform public.reorder_chapters(jsonb_build_array(
    jsonb_build_object('id', c1, 'position', 0),
    jsonb_build_object('id', c2, 'position', 1),
    jsonb_build_object('id', c3, 'position', 2),
    jsonb_build_object('id', c4, 'position', 3),
    jsonb_build_object('id', ep, 'position', 4)
  ));

  -- (3) Предыдущую главу (3-ю) удалили, но следующая (Эпилог) жива → 4-я встаёт прямо перед Эпилогом.
  delete from public.chapters where id = c4;
  delete from public.chapters where id = c3;
  select id into snap from public.list_deleted_chapters(book) where chapter_id = c4;
  perform public.restore_deleted_chapter(snap);
  got := pg_temp.chapter_order(book);
  if got <> array['Глава 1', 'Глава 2', 'Глава 4', 'Эпилог'] then
    raise exception '(3) без prev должна встать перед next: %', got;
  end if;
  -- Вернём 3-ю (её prev=c2, next=ep; встанет после c2 → 1, 2, 3, 4, Эпилог).
  select id into snap from public.list_deleted_chapters(book) where chapter_id = c3;
  perform public.restore_deleted_chapter(snap);
  got := pg_temp.chapter_order(book);
  if got <> array['Глава 1', 'Глава 2', 'Глава 3', 'Глава 4', 'Эпилог'] then
    raise exception '(3б) возврат 3-й сломал порядок: %', got;
  end if;

  -- (4) Первая глава удалена (prev=null, next=c2), добавлен Пролог в начало → Глава 1 встаёт перед Главой 2.
  delete from public.chapters where id = c1;
  insert into public.chapters (book_id, user_id, title, position) values (book, o, 'Пролог', 0) returning id into pr;
  perform public.reorder_chapters(jsonb_build_array(
    jsonb_build_object('id', pr, 'position', 0),
    jsonb_build_object('id', c2, 'position', 1),
    jsonb_build_object('id', c3, 'position', 2),
    jsonb_build_object('id', c4, 'position', 3),
    jsonb_build_object('id', ep, 'position', 4)
  ));
  select id into snap from public.list_deleted_chapters(book) where chapter_id = c1;
  perform public.restore_deleted_chapter(snap);
  got := pg_temp.chapter_order(book);
  if got <> array['Пролог', 'Глава 1', 'Глава 2', 'Глава 3', 'Глава 4', 'Эпилог'] then
    raise exception '(4) первая глава должна встать перед c2: %', got;
  end if;

  -- (5) Обеих соседних глав уже нет: явная позиция p_position ставит куда выбрал автор (и зажимает края).
  delete from public.chapters where id = c4;
  delete from public.chapters where id = c3;
  delete from public.chapters where id = ep;
  select id into snap from public.list_deleted_chapters(book) where chapter_id = c4;
  -- Посторонний и anon по-прежнему не могут вызвать 2-аргументную версию.
  perform pg_temp.act(s);
  if not pg_temp.fails(format('select public.restore_deleted_chapter(%L, 1)', snap), 'not_found') then
    raise exception '(5) посторонний вызвал restore_deleted_chapter(uuid, int)';
  end if;
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  if not pg_temp.fails(format('select public.restore_deleted_chapter(%L, 1)', snap)) then
    raise exception '(5) anon вызвал restore_deleted_chapter(uuid, int)';
  end if;
  perform pg_temp.act(o);
  -- Ставим c4 на позицию 1 (после Пролога, перед Главой 1).
  perform public.restore_deleted_chapter(snap, 1);
  got := pg_temp.chapter_order(book);
  if got <> array['Пролог', 'Глава 4', 'Глава 1', 'Глава 2'] then
    raise exception '(5) явная позиция 1 дала %', got;
  end if;
  -- Отрицательный индекс зажимается в 0 (начало), слишком большой — в конец.
  delete from public.chapters where id = c4;
  select id into snap from public.list_deleted_chapters(book) where chapter_id = c4;
  perform public.restore_deleted_chapter(snap, -5);
  got := pg_temp.chapter_order(book);
  if got[1] <> 'Глава 4' then
    raise exception '(5) отрицательный p_position должен ставить в начало: %', got;
  end if;
  delete from public.chapters where id = c4;
  select id into snap from public.list_deleted_chapters(book) where chapter_id = c4;
  perform public.restore_deleted_chapter(snap, 99);
  got := pg_temp.chapter_order(book);
  if got[array_length(got, 1)] <> 'Глава 4' then
    raise exception '(5) большой p_position должен ставить в конец: %', got;
  end if;

  -- (6) Старый снимок (без ключа placement в snapshot):
  --     вызов старого клиента (1 аргумент) ставит в конец без ошибки; явный p_position работает.
  delete from public.chapters where id = c4;
  reset role;
  update public.deleted_chapters
     set snapshot = snapshot - 'placement'
   where chapter_id = c4;
  perform pg_temp.act(o);
  select * into r from public.list_deleted_chapters(book) where chapter_id = c4;
  if r.prev_chapter_id is not null or r.next_chapter_id is not null then
    raise exception '(6) у старого снимка соседи должны быть null';
  end if;
  perform public.restore_deleted_chapter(r.id);
  got := pg_temp.chapter_order(book);
  if got[array_length(got, 1)] <> 'Глава 4' then
    raise exception '(6) старый снимок без p_position должен встать в конец: %', got;
  end if;

  -- (7) Дублирующиеся position (порядок держится на created_at): средняя возвращается на своё место.
  reset role;
  update public.chapters set position = 0, created_at = now() - interval '4 hours' where id = pr;
  update public.chapters set position = 0, created_at = now() - interval '3 hours' where id = c1;
  update public.chapters set position = 0, created_at = now() - interval '2 hours' where id = c2;
  update public.chapters set position = 0, created_at = now() - interval '1 hour'  where id = c4;
  perform pg_temp.act(o);
  got := pg_temp.chapter_order(book);
  delete from public.chapters where id = c2;
  select id into snap from public.list_deleted_chapters(book) where chapter_id = c2 order by deleted_at desc limit 1;
  perform public.restore_deleted_chapter(snap);
  if pg_temp.chapter_order(book) <> got then
    raise exception '(7) при равных position порядок не сохранился: было %, стало %', got, pg_temp.chapter_order(book);
  end if;

  -- (8) Пустая книга: восстановление ставит на позицию 0 без ошибок.
  delete from public.chapters where book_id = book;
  select id into snap from public.list_deleted_chapters(book) where chapter_id = c1 order by deleted_at desc limit 1;
  perform public.restore_deleted_chapter(snap);
  got := pg_temp.chapter_order(book);
  if got <> array['Глава 1'] then
    raise exception '(8) в пустой книге ожидалась [Глава 1], получено %', got;
  end if;
end $$;

rollback;
