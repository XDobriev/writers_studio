-- Участники и место события (F-18): своя книга, удаление героя и места без потери события, перенос в продолжение, права.
-- Запускать в изолированном окружении.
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
  o uuid := gen_random_uuid(); -- владелец
  e uuid := gen_random_uuid(); -- редактор
  v uuid := gen_random_uuid(); -- читатель
  book uuid; other uuid; copy uuid; bare uuid;
  anna uuid; oleg uuid; alien uuid; town uuid; alien_town uuid; later uuid := gen_random_uuid();
  ev uuid; r record; n int; tok text;
begin
  insert into auth.users (id, email) select u, u || '@example.test' from unnest(array[o, e, v]) u;
  insert into public.profiles (user_id) select u from unnest(array[o, e, v]) u on conflict (user_id) do nothing;
  update public.profiles set plan = 'pro', plan_expires_at = now() + interval '30 days' where user_id = o;

  perform pg_temp.act(o);
  insert into public.books (user_id, title) values (o, 'Книга') returning id into book;
  insert into public.books (user_id, title) values (o, 'Другая') returning id into other;
  insert into public.characters (book_id, user_id, name) values (book, o, 'Анна') returning id into anna;
  insert into public.characters (book_id, user_id, name) values (book, o, 'Олег') returning id into oleg;
  insert into public.characters (book_id, user_id, name) values (other, o, 'Чужой') returning id into alien;
  insert into public.locations (book_id, user_id, name, type) values (book, o, 'Корна', 'city') returning id into town;
  insert into public.locations (book_id, user_id, name, type) values (other, o, 'Не здесь', 'city') returning id into alien_town;

  -- старый клиент новых полей не пишет
  insert into public.timeline_events (book_id, user_id, title, type) values (book, o, 'Без связей', 'plot') returning * into r;
  if r.character_ids <> '{}' or r.location_id is not null then raise exception 'unexpected defaults: %', r; end if;

  -- общее событие — одна запись; порядок автора сохраняется, повтор и герой другой книги убираются
  insert into public.timeline_events (book_id, user_id, title, type, character_ids, location_id)
    values (book, o, 'Встреча', 'plot', array[oleg, anna, oleg, alien], town) returning * into r;
  ev := r.id;
  if r.character_ids <> array[oleg, anna] or r.location_id <> town then raise exception 'links not kept: %', r; end if;

  -- герой, которого база ещё не знает (создан без сети), не теряется
  update public.timeline_events set character_ids = array[oleg, anna, later] where id = ev returning * into r;
  if r.character_ids <> array[oleg, anna, later] then raise exception 'unknown character dropped: %', r; end if;
  insert into public.characters (id, book_id, user_id, name) values (later, book, o, 'Позже');

  -- место другой книги и удалённое место — пусто, а не ошибка
  update public.timeline_events set location_id = alien_town where id = ev returning * into r;
  if r.location_id is not null then raise exception 'foreign location kept'; end if;
  update public.timeline_events set location_id = gen_random_uuid() where id = ev returning * into r;
  if r.location_id is not null then raise exception 'missing location kept'; end if;
  update public.timeline_events set location_id = town where id = ev;

  -- перенос в продолжение: связи ведут к копиям, а без героев и карты остаются пустыми
  insert into public.books (user_id, title) values (o, 'Продолжение') returning id into copy;
  perform public.duplicate_book_content(book, copy, true, true, false, true, false);
  select t.*, (select array_agg(c.name order by u.place) from unnest(t.character_ids) with ordinality u(id, place)
      join public.characters c on c.id = u.id and c.book_id = copy) as names,
    (select l.name from public.locations l where l.id = t.location_id and l.book_id = copy) as town
    into r from public.timeline_events t where t.book_id = copy and t.title = 'Встреча';
  if r.names is distinct from array['Олег', 'Анна', 'Позже'] or r.town is distinct from 'Корна' then raise exception 'copy links: %', r; end if;
  insert into public.books (user_id, title) values (o, 'Только хронология') returning id into bare;
  perform public.duplicate_book_content(book, bare, false, false, false, true, false);
  select * into r from public.timeline_events where book_id = bare and title = 'Встреча';
  if r.character_ids <> '{}' or r.location_id is not null then raise exception 'bare copy links: %', r; end if;

  -- удалили героя и место: событие и остальные участники на месте, копии не тронуты
  delete from public.characters where id = anna;
  delete from public.locations where id = town;
  select * into r from public.timeline_events where id = ev;
  if r.title <> 'Встреча' or r.character_ids <> array[oleg, later] or r.location_id is not null then raise exception 'after delete: %', r; end if;
  if (select cardinality(character_ids) from public.timeline_events where book_id = copy and title = 'Встреча') <> 3 then
    raise exception 'copy changed';
  end if;

  -- удаление события героев не трогает
  delete from public.timeline_events where id = ev;
  if (select count(*) from public.characters where book_id = book) <> 2 then raise exception 'characters lost with event'; end if;

  -- редактор связывает, читатель нет
  insert into public.timeline_events (book_id, user_id, title, type) values (book, o, 'Для соавтора', 'plot') returning id into ev;
  tok := public.create_book_invitation(book, null, 'editor');
  perform pg_temp.act(e, e || '@example.test');
  perform public.accept_book_invitation(tok);
  update public.timeline_events set character_ids = array[oleg] where id = ev;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'editor cannot link'; end if;
  perform pg_temp.act(o);
  tok := public.create_book_invitation(book, null, 'viewer');
  perform pg_temp.act(v, v || '@example.test');
  perform public.accept_book_invitation(tok);
  if (select character_ids from public.timeline_events where id = ev) <> array[oleg] then raise exception 'viewer cannot see links'; end if;
  update public.timeline_events set character_ids = '{}' where id = ev;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'viewer linked'; end if;

  -- книга удаляется целиком вместе с героями и событиями
  perform pg_temp.act(o);
  delete from public.books where id = book;
  if exists (select 1 from public.timeline_events where book_id = book) then raise exception 'events survived the book'; end if;
end $$;

rollback;
