-- F-26: энциклопедия книги — статьи, категории которых называет автор.
-- Не применять в проде без разрешения владельца. Применить до мержа клиента; прежний клиент с новой базой
-- работает: он не знает о таблице, а duplicate_book_content без p_encyclopedia ведёт себя как раньше.
-- Проверка: supabase/tests/encyclopedia_articles.sql.
--
-- ROLLBACK (статьи пропадут): drop function public.duplicate_book_content(uuid, uuid, boolean, boolean, boolean, boolean, boolean);
--   вернуть duplicate_book_content из 20261208100000 (и её права), private.hand_rows_to_book_owner из 20261208101000,
--   enforce_free_plan_limits из 20261207180000; drop table public.encyclopedia_articles.

create table public.encyclopedia_articles (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.books(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default '',
  aliases text[] not null default '{}',
  category text,
  body text not null default '',
  match_lowercase boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on column public.encyclopedia_articles.category is 'Слово автора; null — без категории. Готового списка нет';
comment on column public.encyclopedia_articles.match_lowercase is 'false — название ищется в тексте только с заглавной буквы';
create index encyclopedia_articles_book_id_idx on public.encyclopedia_articles (book_id);
create index encyclopedia_articles_user_id_idx on public.encyclopedia_articles (user_id);

alter table public.encyclopedia_articles enable row level security;
revoke all on table public.encyclopedia_articles from anon, authenticated;
grant select, insert, update, delete on table public.encyclopedia_articles to authenticated;

create policy "encyclopedia_articles select member" on public.encyclopedia_articles
  for select to authenticated using (private.can_view_book(book_id));
create policy "encyclopedia_articles insert editor" on public.encyclopedia_articles
  for insert to authenticated
  with check (user_id = (select auth.uid()) and private.can_edit_book(book_id));
create policy "encyclopedia_articles update editor" on public.encyclopedia_articles
  for update to authenticated
  using (private.can_edit_book(book_id)) with check (private.can_edit_book(book_id));
create policy "encyclopedia_articles delete editor" on public.encyclopedia_articles
  for delete to authenticated using (private.can_edit_book(book_id));

create trigger keep_user_id before update on public.encyclopedia_articles
  for each row execute function private.keep_user_id();
create trigger set_user_id before insert on public.encyclopedia_articles
  for each row execute function private.set_user_id();
create trigger encyclopedia_articles_touch_updated_at before update on public.encyclopedia_articles
  for each row execute function public.touch_updated_at();

-- Бесплатный тариф: 10 статей в книге, по тарифу владельца книги.
create or replace function public.enforce_free_plan_limits()
returns trigger
language plpgsql security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_count integer;
  v_limit integer;
  v_payer uuid;
begin
  if TG_TABLE_NAME = 'books' then
    v_payer := NEW.user_id;
  else
    select b.user_id into v_payer from public.books b where b.id = NEW.book_id;
    v_payer := coalesce(v_payer, NEW.user_id);
  end if;

  if public.is_paid(v_payer) then
    return NEW;
  end if;

  if TG_TABLE_NAME = 'books' then
    perform pg_advisory_xact_lock(hashtext('plan_limit:books:' || NEW.user_id::text));
    -- свои книги и демо считаются раздельно
    select count(*) into v_count from public.books
      where user_id = NEW.user_id and is_sample = NEW.is_sample;
    v_limit := 1;
  elsif TG_TABLE_NAME = 'characters' then
    perform pg_advisory_xact_lock(hashtext('plan_limit:characters:' || NEW.book_id::text));
    select count(*) into v_count from public.characters where book_id = NEW.book_id;
    v_limit := 3;
  elsif TG_TABLE_NAME = 'timeline_events' then
    perform pg_advisory_xact_lock(hashtext('plan_limit:timeline:' || NEW.book_id::text));
    select count(*) into v_count from public.timeline_events where book_id = NEW.book_id;
    v_limit := 10;
  elsif TG_TABLE_NAME = 'encyclopedia_articles' then
    perform pg_advisory_xact_lock(hashtext('plan_limit:encyclopedia:' || NEW.book_id::text));
    select count(*) into v_count from public.encyclopedia_articles where book_id = NEW.book_id;
    v_limit := 10;
  else
    return NEW;
  end if;

  if v_count >= v_limit then
    raise exception 'plan_limit' using errcode = 'P0001', detail = TG_TABLE_NAME, hint = 'upgrade';
  end if;
  return NEW;
end;
$function$;

create trigger encyclopedia_articles_free_plan_limit before insert on public.encyclopedia_articles
  for each row execute function public.enforce_free_plan_limits();

-- Статьи соавтора остаются в книге после удаления его аккаунта.
create or replace function private.hand_rows_to_book_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  foreach t in array array[
    'chapters', 'characters', 'chapter_characters', 'character_relations', 'character_relationships',
    'character_relationship_events', 'timeline_events', 'locations', 'location_connections',
    'map_stamps', 'notes', 'draft_scenes', 'encyclopedia_articles'
  ] loop
    execute format('update public.%I r set user_id = b.user_id from public.books b
                     where b.id = r.book_id and r.user_id = $1 and b.user_id <> $1
                       and exists (select 1 from auth.users u where u.id = b.user_id)', t) using old.id;
  end loop;

  update public.chapter_versions v set user_id = b.user_id
    from public.chapters c
    join public.books b on b.id = c.book_id
   where c.id = v.chapter_id and v.user_id = old.id and b.user_id <> old.id
     and exists (select 1 from auth.users u where u.id = b.user_id); -- владелец удаляется тем же запросом

  return old;
end;
$$;

-- Перенос в продолжение серии. Прежняя сигнатура удаляется: из двух PostgREST не выберет нужную.
drop function public.duplicate_book_content(uuid, uuid, boolean, boolean, boolean, boolean);
CREATE FUNCTION public.duplicate_book_content(p_source uuid, p_target uuid, p_characters boolean, p_locations_map boolean, p_notes boolean, p_timeline boolean, p_encyclopedia boolean DEFAULT false)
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

  if p_characters then
    create temp table _cmap (old_id uuid, new_id uuid) on commit drop;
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
    create temp table _lmap (old_id uuid, new_id uuid) on commit drop;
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
      (id, book_id, user_id, title, description, type, era, position, chapter_id)
    select gen_random_uuid(), p_target, v_uid, e.title, e.description, e.type,
       e.era, e.position, null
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
revoke all on function public.duplicate_book_content(uuid, uuid, boolean, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.duplicate_book_content(uuid, uuid, boolean, boolean, boolean, boolean, boolean) to authenticated;
