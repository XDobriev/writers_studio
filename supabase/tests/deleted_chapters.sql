-- Проверка 20261213120000_deleted_chapters.sql (F-17): корзина удалённых глав.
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

do $$
declare
  o  uuid := gen_random_uuid(); -- владелец
  e  uuid := gen_random_uuid(); -- редактор
  v  uuid := gen_random_uuid(); -- читатель
  s  uuid := gen_random_uuid(); -- посторонний
  o_del uuid := gen_random_uuid(); -- аккаунт, который удалим целиком

  book uuid;
  book_del uuid;
  ch1 uuid;
  ch2 uuid;
  ch_del uuid;
  c1 uuid;
  n_a uuid;
  n_moved uuid;
  t_a uuid;
  tok_e text;
  tok_v text;
  snap_id uuid;
  restored uuid;
  n int;
  r record;
begin
  insert into auth.users (id, email) values
    (o,  'o-'  || o  || '@example.test'),
    (e,  'e-'  || e  || '@example.test'),
    (v,  'v-'  || v  || '@example.test'),
    (s,  's-'  || s  || '@example.test'),
    (o_del, 'odel-' || o_del || '@example.test');
  insert into public.profiles (user_id, plan) values
    (o, 'lifetime'), (e, 'free'), (v, 'free'), (s, 'free'), (o_del, 'lifetime')
  on conflict (user_id) do update set plan = excluded.plan;

  perform pg_temp.act(o);
  insert into public.books (user_id, title) values (o, 'Книга') returning id into book;
  insert into public.chapters (book_id, user_id, title, position, content, words)
    values (book, o, 'Первая', 0, '<p>текст первой</p>', 3) returning id into ch1;
  insert into public.chapters (book_id, user_id, title, position, content, words)
    values (book, o, 'Вторая', 1, '<p>текст второй</p>', 3) returning id into ch2;
  insert into public.characters (book_id, user_id, name) values (book, o, 'Герой') returning id into c1;
  insert into public.chapter_characters (book_id, user_id, chapter_id, character_id, manually_added)
    values (book, o, ch1, c1, true);
  insert into public.chapter_versions (chapter_id, user_id, content, trigger, label)
    values (ch1, o, '<p>старая версия</p>', 'manual', 'веха');
  insert into public.notes (book_id, user_id, text, chapter_id) values (book, o, 'заметка', ch1) returning id into n_a;
  insert into public.notes (book_id, user_id, text, chapter_id) values (book, o, 'уйдёт к другой', ch1) returning id into n_moved;
  insert into public.timeline_events (book_id, user_id, title, chapter_id) values (book, o, 'событие', ch1) returning id into t_a;

  tok_e := public.create_book_invitation(book, null, 'editor');
  tok_v := public.create_book_invitation(book, null, 'viewer');
  perform pg_temp.act(e);
  perform public.accept_book_invitation(tok_e);
  perform pg_temp.act(v);
  perform public.accept_book_invitation(tok_v);

  -- (а) Удаление главы кладёт один снимок: сама глава, версия, привязка, ссылки.
  perform pg_temp.act(o);
  delete from public.chapters where id = ch1;
  reset role;
  select count(*) into n from public.deleted_chapters where book_id = book;
  if n <> 1 then raise exception '(а) ожидался один снимок, получено %', n; end if;
  select * into r from public.deleted_chapters where book_id = book;
  snap_id := r.id;
  if r.chapter_id <> ch1 or r.title <> 'Первая' or r.words <> 3 or r.deleted_by <> o then
    raise exception '(а) поля снимка неверны: %', to_jsonb(r);
  end if;
  if jsonb_array_length(r.snapshot -> 'versions') <> 1
     or jsonb_array_length(r.snapshot -> 'characters') <> 1
     or jsonb_array_length(r.snapshot #> '{refs,notes}') <> 2
     or jsonb_array_length(r.snapshot #> '{refs,timeline_events}') <> 1 then
    raise exception '(а) в снимке нет связанных данных: %', r.snapshot - 'chapter';
  end if;
  -- каскад очистил связи, а ссылки заметки и события обнулились
  if exists (select 1 from public.notes where id = n_a and chapter_id is not null) then
    raise exception '(а) chapter_id заметки не обнулился';
  end if;

  -- (б) Читатель и посторонний ничего не видят и не возвращают; прямого доступа к таблице нет.
  perform pg_temp.act(v);
  select count(*) into n from public.list_deleted_chapters(book);
  if n <> 0 then raise exception '(б) читатель видит корзину'; end if;
  if not pg_temp.fails(format('select public.restore_deleted_chapter(%L)', snap_id), 'not_found') then
    raise exception '(б) читатель вернул главу';
  end if;
  perform pg_temp.act(s);
  select count(*) into n from public.list_deleted_chapters(book);
  if n <> 0 then raise exception '(б) посторонний видит корзину'; end if;
  if not pg_temp.fails(format('select public.restore_deleted_chapter(%L)', snap_id), 'not_found') then
    raise exception '(б) посторонний вернул главу';
  end if;
  if not pg_temp.fails('select * from public.deleted_chapters') then
    raise exception '(б) прямой select из deleted_chapters разрешён';
  end if;
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  if not pg_temp.fails(format('select public.restore_deleted_chapter(%L)', snap_id)) then
    raise exception '(б) anon вызвал restore_deleted_chapter';
  end if;
  reset role;

  -- (в) Заметка успела уйти к другой главе: при возврате за ней остаётся другая привязка.
  perform pg_temp.act(o);
  update public.notes set chapter_id = ch2 where id = n_moved;

  -- (г) Редактор видит и возвращает; «навсегда» ему нельзя.
  perform pg_temp.act(e);
  select count(*) into n from public.list_deleted_chapters(book);
  if n <> 1 then raise exception '(г) редактор не видит корзину'; end if;
  if not pg_temp.fails(format('select public.purge_deleted_chapter(%L)', snap_id), 'forbidden') then
    raise exception '(г) редактор удалил навсегда';
  end if;
  restored := public.restore_deleted_chapter(snap_id);
  if restored <> ch1 then raise exception '(г) вернулась не та глава: %', restored; end if;

  -- (д) Глава вернулась целиком: тот же id, текст, на прежнем месте (перед «Второй»), с версией, привязкой, ссылками.
  reset role;
  select * into r from public.chapters where id = ch1;
  if r.title <> 'Первая' or r.content <> '<p>текст первой</p>' or r.book_id <> book then
    raise exception '(д) глава восстановлена неверно: %', to_jsonb(r);
  end if;
  if r.position <> 0 then raise exception '(д) позиция должна быть прежней (0), а не %', r.position; end if;
  if r.user_id <> e then raise exception '(д) автором должен стать вернувший'; end if;
  if not exists (select 1 from public.chapter_versions where chapter_id = ch1 and label = 'веха') then
    raise exception '(д) версия не вернулась';
  end if;
  if not exists (select 1 from public.chapter_characters where chapter_id = ch1 and character_id = c1 and manually_added) then
    raise exception '(д) привязка персонажа не вернулась';
  end if;
  if not exists (select 1 from public.notes where id = n_a and chapter_id = ch1) then
    raise exception '(д) заметка не перепривязалась';
  end if;
  if not exists (select 1 from public.timeline_events where id = t_a and chapter_id = ch1) then
    raise exception '(д) событие хронологии не перепривязалось';
  end if;
  if not exists (select 1 from public.notes where id = n_moved and chapter_id = ch2) then
    raise exception '(в) чужая перепривязка заметки затёрта';
  end if;
  if exists (select 1 from public.deleted_chapters where id = snap_id) then
    raise exception '(д) снимок остался после возврата';
  end if;

  -- (е) Повторный возврат того же снимка — not_found.
  perform pg_temp.act(o);
  if not pg_temp.fails(format('select public.restore_deleted_chapter(%L)', snap_id), 'not_found') then
    raise exception '(е) повторный возврат не отклонён';
  end if;

  -- (ж) Главу с занятым id вернуть нельзя: chapter_exists.
  delete from public.chapters where id = ch2;
  reset role;
  select id into snap_id from public.deleted_chapters where chapter_id = ch2;
  insert into public.chapters (id, book_id, user_id, title) values (ch2, book, o, 'Заняла место');
  perform pg_temp.act(o);
  if not pg_temp.fails(format('select public.restore_deleted_chapter(%L)', snap_id), 'chapter_exists') then
    raise exception '(ж) занятый id не отклонён';
  end if;

  -- (з) «Навсегда»: владелец удаляет.
  perform public.purge_deleted_chapter(snap_id);
  reset role;
  if exists (select 1 from public.deleted_chapters where id = snap_id) then
    raise exception '(з) снимок остался после purge';
  end if;

  -- (и) Срок хранения: старше 30 дней не виден и не возвращается, а очистка его удаляет.
  perform pg_temp.act(o);
  delete from public.chapters where id = ch2;
  reset role;
  update public.deleted_chapters set deleted_at = now() - interval '31 days' where chapter_id = ch2;
  select id into snap_id from public.deleted_chapters where chapter_id = ch2;
  perform pg_temp.act(o);
  select count(*) into n from public.list_deleted_chapters(book);
  if n <> 0 then raise exception '(и) просроченный снимок виден'; end if;
  if not pg_temp.fails(format('select public.restore_deleted_chapter(%L)', snap_id), 'not_found') then
    raise exception '(и) просроченный снимок вернулся';
  end if;
  reset role;
  perform private.cleanup_deleted_chapters();
  if exists (select 1 from public.deleted_chapters where id = snap_id) then
    raise exception '(и) очистка не удалила просроченный снимок';
  end if;

  -- (к) Удаление книги и аккаунта не копит корзину.
  perform pg_temp.act(o_del);
  insert into public.books (user_id, title) values (o_del, 'На удаление') returning id into book_del;
  insert into public.chapters (book_id, user_id, title) values (book_del, o_del, 'Глава') returning id into ch_del;
  delete from public.books where id = book_del;
  reset role;
  if exists (select 1 from public.deleted_chapters where chapter_id = ch_del) then
    raise exception '(к) удаление книги оставило снимок главы';
  end if;

  perform pg_temp.act(o_del);
  insert into public.books (user_id, title) values (o_del, 'Вторая на удаление') returning id into book_del;
  insert into public.chapters (book_id, user_id, title) values (book_del, o_del, 'Глава') returning id into ch_del;
  reset role;
  delete from auth.users where id = o_del;
  if exists (select 1 from public.deleted_chapters where book_id = book_del) then
    raise exception '(к) удаление аккаунта оставило снимок главы';
  end if;

  -- (л) Пока глава лежала в корзине, соавтор-автор версии удалил аккаунт: возврат проходит,
  -- версия переходит владельцу книги (как hand_rows_to_book_owner).
  -- (м) Автокопии A → B → A возвращаются все: вставка идёт от старых к новым.
  perform set_config('request.jwt.claims', '', true);
  insert into public.chapters (book_id, user_id, title) values (book, o, 'С историей') returning id into ch_del;
  insert into public.chapter_versions (chapter_id, user_id, content, trigger, created_at) values
    (ch_del, e, '<p>A</p>', 'timer', now() - interval '3 hours'),
    (ch_del, e, '<p>B</p>', 'timer', now() - interval '2 hours'),
    (ch_del, o, '<p>A</p>', 'timer', now() - interval '1 hour');
  perform pg_temp.act(o);
  delete from public.chapters where id = ch_del;
  reset role;
  -- Порядок в снимке намеренно «новые первыми»: восстановление не должно на него полагаться.
  update public.deleted_chapters set snapshot = jsonb_set(snapshot, '{versions}', (
    select jsonb_agg(x order by (x ->> 'created_at')::timestamptz desc)
      from jsonb_array_elements(snapshot -> 'versions') x
  )) where chapter_id = ch_del;
  select id into snap_id from public.deleted_chapters where chapter_id = ch_del;
  perform set_config('request.jwt.claims', '', true);
  delete from auth.users where id = e;
  perform pg_temp.act(o);
  perform public.restore_deleted_chapter(snap_id);
  reset role;
  select count(*) into n from public.chapter_versions where chapter_id = ch_del;
  if n <> 3 then raise exception '(м) вернулись не все версии: %', n; end if;
  if exists (select 1 from public.chapter_versions where chapter_id = ch_del and user_id <> o) then
    raise exception '(л) версия удалённого соавтора не перешла владельцу';
  end if;
end $$;

rollback;
