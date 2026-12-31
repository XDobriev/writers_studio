-- F-18: участники и место события хронологии. docs/features/timeline.md#links
--
-- Участники — массив в самой строке, а не таблица связей: событие остаётся одной записью для офлайн-очереди,
-- повтора отправки и прав соавторов. Внешнего ключа у массива нет, его заменяют два триггера:
--   event_links_in_book — ссылки на героев и места другой книги убираются, а не отклоняются;
--   forget_deleted_characters — удалённый герой уходит из событий, сами события остаются.
-- Неизвестный id героя сохраняется: герой, созданный без сети, может прийти позже события.
--
-- Применять до выкладки клиента: он пишет новые поля. Старый клиент работает и с ними.
-- Проверка: supabase/tests/event_links.sql.
--
-- ROLLBACK (связи пропадут): вернуть duplicate_book_content из 20261226100000;
--   drop trigger event_links_in_book on public.timeline_events; drop trigger forget_deleted_characters on public.characters;
--   drop function private.event_links_in_book(), private.forget_deleted_characters();
--   alter table public.timeline_events drop column character_ids, drop column location_id;
begin;

alter table public.timeline_events
  add column character_ids uuid[] not null default '{}' check (cardinality(character_ids) <= 500),
  add column location_id uuid references public.locations(id) on delete set null;
comment on column public.timeline_events.character_ids is 'Участники события. Целостность держат триггеры, а не внешний ключ';
create index timeline_events_location_id_idx on public.timeline_events (location_id) where location_id is not null;

create function private.event_links_in_book() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if cardinality(new.character_ids) > 0 then
    new.character_ids := array(
      select u.id from unnest(new.character_ids) with ordinality as u(id, place)
      where u.id is not null
        and not exists (select 1 from public.characters c where c.id = u.id and c.book_id <> new.book_id)
      group by u.id order by min(u.place));
  end if;
  -- Места без сети не создаются: неизвестное место — удалённое. Ошибка внешнего ключа застряла бы в очереди.
  if new.location_id is not null
    and not exists (select 1 from public.locations l where l.id = new.location_id and l.book_id = new.book_id) then
    new.location_id := null;
  end if;
  return new;
end $$;

create trigger event_links_in_book
  before insert or update of character_ids, location_id, book_id on public.timeline_events
  for each row execute function private.event_links_in_book();

create function private.forget_deleted_characters() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_gone uuid[] := array(select id from gone);
begin
  update public.timeline_events e
  set character_ids = array(select u.id from unnest(e.character_ids) with ordinality as u(id, place)
    where u.id <> all (v_gone) order by u.place)
  where e.book_id in (select book_id from gone) and e.character_ids && v_gone;
  return null;
end $$;

create trigger forget_deleted_characters
  after delete on public.characters referencing old table as gone
  for each statement execute function private.forget_deleted_characters();

revoke all on function private.event_links_in_book(), private.forget_deleted_characters() from public, anon, authenticated;

-- Перенос в книгу серии: участники и место указывают на копии. Без переноса героев или карты связь остаётся пустой.
CREATE OR REPLACE FUNCTION public.duplicate_book_content(p_source uuid, p_target uuid, p_characters boolean, p_locations_map boolean, p_notes boolean, p_timeline boolean, p_encyclopedia boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid    uuid := auth.uid();
  v_series uuid;
  v_order  int;
begin
  if v_uid is null then
    raise exception 'unauthenticated';
  end if;
  if p_source = p_target then
    raise exception 'source equals target';
  end if;
  if (select user_id from public.books where id = p_source) is distinct from v_uid then
    raise exception 'forbidden';
  end if;
  if (select user_id from public.books where id = p_target) is distinct from v_uid then
    raise exception 'forbidden';
  end if;
  -- Перенос только в пустую книгу: повторный вызов (двойной клик) задваивал содержимое.
  if exists (select 1 from public.characters where book_id = p_target)
     or exists (select 1 from public.locations where book_id = p_target)
     or exists (select 1 from public.notes where book_id = p_target)
     or exists (select 1 from public.timeline_events where book_id = p_target)
     or exists (select 1 from public.map_stamps where book_id = p_target)
     or exists (select 1 from public.encyclopedia_articles where book_id = p_target) then
    raise exception 'target not empty' using errcode = 'P0001';
  end if;

  -- Таблицы соответствия нужны и событиям: пустая значит, что героев или карту не переносят.
  drop table if exists pg_temp._cmap, pg_temp._lmap;
  create temp table _cmap (old_id uuid, new_id uuid) on commit drop;
  create temp table _lmap (old_id uuid, new_id uuid) on commit drop;

  if p_characters then
    insert into _cmap
      select id, gen_random_uuid() from public.characters where book_id = p_source;

    insert into public.characters
      (id, book_id, user_id, name, aliases, role, position, quote, age,
       appearance, personality, backstory, notes, gap, interior_life,
       exterior_life, avatar_url)
    select m.new_id, p_target, v_uid, c.name, c.aliases, c.role, c.position,
       c.quote, c.age, c.appearance, c.personality, c.backstory, c.notes,
       c.gap, c.interior_life, c.exterior_life, c.avatar_url
    from public.characters c
    join _cmap m on m.old_id = c.id;

    insert into public.character_relationships
      (id, book_id, user_id, char_a_id, char_b_id, label_a, label_b, is_secret)
    select gen_random_uuid(), p_target, v_uid,
      case when ma.new_id < mb.new_id then ma.new_id else mb.new_id end,
      case when ma.new_id < mb.new_id then mb.new_id else ma.new_id end,
      case when ma.new_id < mb.new_id then coalesce(last_event.label_a, r.label_a) else coalesce(last_event.label_b, r.label_b) end,
      case when ma.new_id < mb.new_id then coalesce(last_event.label_b, r.label_b) else coalesce(last_event.label_a, r.label_a) end,
      coalesce(last_event.is_secret, r.is_secret)
    from public.character_relationships r
    join _cmap ma on ma.old_id = r.char_a_id
    join _cmap mb on mb.old_id = r.char_b_id
    left join lateral (
      select e.label_a, e.label_b, e.is_secret
      from public.character_relationship_events e
      join public.chapters chapter on chapter.id = e.chapter_id and chapter.book_id = p_source
      where e.relationship_id = r.id and e.book_id = p_source
      order by chapter.position desc, chapter.created_at desc, chapter.id desc
      limit 1
    ) last_event on true
    where r.book_id = p_source;
  end if;

  if p_locations_map then
    insert into _lmap
      select id, gen_random_uuid() from public.locations where book_id = p_source;

    insert into public.locations
      (id, book_id, user_id, name, description, type, role, size, position, x, y)
    select m.new_id, p_target, v_uid, l.name, l.description, l.type, l.role,
       l.size, l.position, l.x, l.y
    from public.locations l
    join _lmap m on m.old_id = l.id;

    insert into public.location_connections
      (id, book_id, user_id, from_id, to_id, label, style)
    select gen_random_uuid(), p_target, v_uid, mf.new_id, mt.new_id, c.label, c.style
    from public.location_connections c
    join _lmap mf on mf.old_id = c.from_id
    join _lmap mt on mt.old_id = c.to_id
    where c.book_id = p_source;

    insert into public.map_stamps
      (id, book_id, user_id, type, size, x, y)
    select gen_random_uuid(), p_target, v_uid, s.type, s.size, s.x, s.y
    from public.map_stamps s
    where s.book_id = p_source;

    update public.books t
      set map_bg_url = s.map_bg_url, map_template = s.map_template
    from public.books s
    where t.id = p_target and s.id = p_source;
  end if;

  if p_notes then
    insert into public.notes
      (id, book_id, user_id, kind, text, position, custom_color, custom_label, chapter_id, created_at)
    select gen_random_uuid(), p_target, v_uid, n.kind, n.text, n.position,
       n.custom_color, n.custom_label, null, n.created_at
    from public.notes n
    where n.book_id = p_source;
  end if;

  if p_timeline then
    insert into public.timeline_events
      (id, book_id, user_id, title, description, type, era, position, chapter_id, character_ids, location_id)
    select gen_random_uuid(), p_target, v_uid, e.title, e.description, e.type,
       e.era, e.position, null,
       array(select m.new_id from unnest(e.character_ids) with ordinality as u(id, place)
         join _cmap m on m.old_id = u.id order by u.place),
       (select m.new_id from _lmap m where m.old_id = e.location_id)
    from public.timeline_events e
    where e.book_id = p_source;
  end if;

  if p_encyclopedia then
    insert into public.encyclopedia_articles
      (id, book_id, user_id, title, aliases, category, body, match_lowercase, created_at)
    select gen_random_uuid(), p_target, v_uid, a.title, a.aliases, a.category, a.body, a.match_lowercase, a.created_at
    from public.encyclopedia_articles a
    where a.book_id = p_source;
  end if;

  select series_id into v_series from public.books where id = p_source;
  if v_series is null then
    insert into public.series (user_id, title)
      select v_uid, title from public.books where id = p_source
      returning id into v_series;
    update public.books set series_id = v_series, series_order = 1 where id = p_source;
  end if;
  select coalesce(max(series_order), 0) + 1 into v_order
    from public.books where series_id = v_series;
  update public.books set series_id = v_series, series_order = v_order where id = p_target;
end;
$function$;

commit;
