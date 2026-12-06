-- F-1: соавторы книги (роли editor / viewer).
-- Доступ к содержимому книги определяется ролью в книге, а не user_id строки.
-- user_id в дочерних таблицах остаётся «кто создал».
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/book_collaborators.sql.

create schema if not exists private;
grant usage on schema private to authenticated;

-- ============================================================
-- 1. Таблицы
-- ============================================================

create table public.book_collaborators (
  book_id    uuid not null references public.books(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       text not null check (role in ('editor', 'viewer')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (book_id, user_id)
);
create index book_collaborators_user_idx on public.book_collaborators (user_id);

create table public.book_invitations (
  id          uuid primary key default gen_random_uuid(),
  book_id     uuid not null references public.books(id) on delete cascade,
  email       text,                       -- null: приглашение по ссылке, любой аккаунт
  role        text not null check (role in ('editor', 'viewer')),
  token_hash  text not null unique,       -- sha256 токена; сам токен не хранится
  invited_by  uuid not null references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null
);
create index book_invitations_book_idx on public.book_invitations (book_id);

alter table public.book_collaborators enable row level security;
alter table public.book_invitations enable row level security;

-- Напрямую приглашения недоступны; соавторов пишут только RPC.
revoke all on public.book_invitations from anon, authenticated;
revoke insert, update, delete on public.book_collaborators from anon, authenticated;
-- Читать свои строки клиент может (политика ниже); права по умолчанию не выдаём по умолчанию, а задаём явно.
grant select on public.book_collaborators to authenticated;

-- ============================================================
-- 2. Функции ролей
-- ============================================================

create or replace function private.book_role(p_book uuid)
returns text
language sql stable security definer
set search_path = ''
as $$
  select case
    when b.user_id = (select auth.uid()) then 'owner'
    else (
      select c.role from public.book_collaborators c
       where c.book_id = b.id and c.user_id = (select auth.uid())
    )
  end
  from public.books b
  where b.id = p_book
$$;

create or replace function private.can_view_book(p_book uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$ select private.book_role(p_book) is not null $$;

create or replace function private.can_edit_book(p_book uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$ select coalesce(private.book_role(p_book) in ('owner', 'editor'), false) $$;

create or replace function private.can_view_chapter(p_chapter uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.chapters c
     where c.id = p_chapter and private.can_view_book(c.book_id)
  )
$$;

create or replace function private.can_edit_chapter(p_chapter uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.chapters c
     where c.id = p_chapter and private.can_edit_book(c.book_id)
  )
$$;

revoke all on function private.book_role(uuid), private.can_view_book(uuid),
  private.can_edit_book(uuid), private.can_view_chapter(uuid),
  private.can_edit_chapter(uuid) from public;
grant execute on function private.book_role(uuid), private.can_view_book(uuid),
  private.can_edit_book(uuid), private.can_view_chapter(uuid),
  private.can_edit_chapter(uuid) to authenticated;

-- ============================================================
-- 3. Политики собственных таблиц
-- ============================================================

create policy "collaborators select" on public.book_collaborators
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (select 1 from public.books b
                where b.id = book_id and b.user_id = (select auth.uid()))
  );

-- ============================================================
-- 4. Политики содержимого книги
-- ============================================================

-- books: видеть могут владелец и соавторы; менять и удалять — только владелец (политики update/delete/insert не меняются).
drop policy if exists "books select own" on public.books;
create policy "books select own" on public.books
  for select to authenticated
  using (user_id = (select auth.uid()) or private.can_view_book(id));
-- Проверка владельца прямо по строке нужна для insert ... returning: функция роли
-- не видит строку, вставленную тем же запросом.

-- Таблицы с book_id и user_id: стандартная схема политик.
do $$
declare
  t   text;
  pol record;
begin
  foreach t in array array[
    'chapters', 'characters', 'chapter_characters', 'character_relations',
    'character_relationships', 'timeline_events', 'locations',
    'location_connections', 'map_stamps', 'notes', 'draft_scenes'
  ] loop
    for pol in
      select policyname from pg_policies
       where schemaname = 'public' and tablename = t and permissive = 'PERMISSIVE'
    loop
      execute format('drop policy %I on public.%I', pol.policyname, t);
    end loop;

    execute format($f$create policy %I on public.%I for select to authenticated
      using (private.can_view_book(book_id))$f$, t || ' select member', t);
    execute format($f$create policy %I on public.%I for insert to authenticated
      with check (user_id = (select auth.uid()) and private.can_edit_book(book_id))$f$,
      t || ' insert editor', t);
    execute format($f$create policy %I on public.%I for update to authenticated
      using (private.can_edit_book(book_id))
      with check (private.can_edit_book(book_id))$f$, t || ' update editor', t);
    execute format($f$create policy %I on public.%I for delete to authenticated
      using (private.can_edit_book(book_id))$f$, t || ' delete editor', t);
  end loop;
end $$;

-- Ограничивающая политика связей: оба героя из той же книги (без привязки к user_id).
drop policy if exists "relationship characters in book" on public.character_relationships;
create policy "relationship characters in book" on public.character_relationships
  as restrictive for all to authenticated
  using (true)
  with check (
    exists (select 1 from public.characters c
             where c.id = character_relationships.char_a_id
               and c.book_id = character_relationships.book_id)
    and exists (select 1 from public.characters c
             where c.id = character_relationships.char_b_id
               and c.book_id = character_relationships.book_id)
  );

-- События отношений.
drop policy if exists "relationship events select own" on public.character_relationship_events;
drop policy if exists "relationship events insert own" on public.character_relationship_events;
drop policy if exists "relationship events update own" on public.character_relationship_events;
drop policy if exists "relationship events delete own" on public.character_relationship_events;

create policy "relationship events select member" on public.character_relationship_events
  for select to authenticated using (private.can_view_book(book_id));

create policy "relationship events insert editor" on public.character_relationship_events
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and private.can_edit_book(book_id)
    and chapter_id is not null
    and exists (select 1 from public.character_relationships r
                 where r.id = character_relationship_events.relationship_id
                   and r.book_id = character_relationship_events.book_id)
    and exists (select 1 from public.chapters c
                 where c.id = character_relationship_events.chapter_id
                   and c.book_id = character_relationship_events.book_id)
  );

create policy "relationship events update editor" on public.character_relationship_events
  for update to authenticated
  using (private.can_edit_book(book_id))
  with check (
    private.can_edit_book(book_id)
    and exists (select 1 from public.character_relationships r
                 where r.id = character_relationship_events.relationship_id
                   and r.book_id = character_relationship_events.book_id)
    and (chapter_id is null or exists (select 1 from public.chapters c
                 where c.id = character_relationship_events.chapter_id
                   and c.book_id = character_relationship_events.book_id))
  );

create policy "relationship events delete editor" on public.character_relationship_events
  for delete to authenticated using (private.can_edit_book(book_id));

-- Версии глав (book_id нет, доступ через главу).
drop policy if exists "chapter_versions select own" on public.chapter_versions;
drop policy if exists "chapter_versions insert own" on public.chapter_versions;
drop policy if exists "chapter_versions delete own" on public.chapter_versions;

create policy "chapter_versions select member" on public.chapter_versions
  for select to authenticated using (private.can_view_chapter(chapter_id));
create policy "chapter_versions insert editor" on public.chapter_versions
  for insert to authenticated
  with check (user_id = (select auth.uid()) and private.can_edit_chapter(chapter_id));
create policy "chapter_versions delete editor" on public.chapter_versions
  for delete to authenticated using (private.can_edit_chapter(chapter_id));

-- Не позволять менять «автора» строки при правке чужой строки.
create or replace function private.keep_user_id()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.user_id := old.user_id;
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'chapters', 'characters', 'chapter_characters', 'character_relations',
    'character_relationships', 'character_relationship_events', 'timeline_events',
    'locations', 'location_connections', 'map_stamps', 'notes', 'draft_scenes'
  ] loop
    execute format('drop trigger if exists keep_user_id on public.%I', t);
    execute format('create trigger keep_user_id before update on public.%I
      for each row execute function private.keep_user_id()', t);
  end loop;
end $$;

-- ============================================================
-- 5. Лимиты Free: считаем по владельцу книги, а не по автору строки
-- ============================================================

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
    select count(*) into v_count from public.books where user_id = NEW.user_id;
    v_limit := 1;
  elsif TG_TABLE_NAME = 'characters' then
    perform pg_advisory_xact_lock(hashtext('plan_limit:characters:' || NEW.book_id::text));
    select count(*) into v_count from public.characters where book_id = NEW.book_id;
    v_limit := 3;
  elsif TG_TABLE_NAME = 'timeline_events' then
    perform pg_advisory_xact_lock(hashtext('plan_limit:timeline:' || NEW.book_id::text));
    select count(*) into v_count from public.timeline_events where book_id = NEW.book_id;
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

-- ============================================================
-- 6. reorder_chapters: разрешить редакторам
-- ============================================================

create or replace function public.reorder_chapters(updates jsonb)
returns void
language plpgsql security definer
set search_path to 'public'
as $function$
declare
  chapter_ids uuid[];
  unauthorized_count int;
begin
  if jsonb_array_length(updates) = 0 then
    return;
  end if;

  select array_agg((item->>'id')::uuid)
    into chapter_ids
    from jsonb_array_elements(updates) as item;

  select count(*)
    into unauthorized_count
    from unnest(chapter_ids) as cid
   where not private.can_edit_chapter(cid);

  if unauthorized_count > 0 then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  update chapters as c
     set position = (item->>'position')::int
    from jsonb_array_elements(updates) as item
   where c.id = (item->>'id')::uuid;
end;
$function$;

-- ============================================================
-- 7. RPC приглашений
-- ============================================================

-- Создать приглашение (только владелец). Возвращает токен: его показывают владельцу
-- как ссылку /invite/<токен>; в БД остаётся только хеш.
create or replace function public.create_book_invitation(
  p_book uuid, p_email text, p_role text
) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_token text;
begin
  if v_uid is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if not exists (select 1 from public.books where id = p_book and user_id = v_uid) then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if p_role not in ('editor', 'viewer') then
    raise exception 'invalid role' using errcode = '22023';
  end if;
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'invalid email' using errcode = '22023';
  end if;

  -- Лимиты: не более 20 приглашений в сутки и 5 соавторов+ожидающих на книгу.
  if (select count(*) from public.book_invitations
       where invited_by = v_uid and created_at > now() - interval '1 day') >= 20 then
    raise exception 'rate_limit' using errcode = 'P0001';
  end if;

  if v_email is not null then
    delete from public.book_invitations
     where book_id = p_book and email = v_email and accepted_at is null;
  end if;

  if (select count(*) from public.book_collaborators where book_id = p_book)
     + (select count(*) from public.book_invitations
         where book_id = p_book and accepted_at is null and expires_at > now()) >= 5 then
    raise exception 'collaborator_limit' using errcode = 'P0001';
  end if;

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.book_invitations (book_id, email, role, token_hash, invited_by)
  values (p_book, v_email, p_role, encode(sha256(convert_to(v_token, 'utf8')), 'hex'), v_uid);

  return v_token;
end;
$$;

-- Принять приглашение. Возвращает id книги.
create or replace function public.accept_book_invitation(p_token text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_mail  text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_inv   public.book_invitations%rowtype;
begin
  if v_uid is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  select * into v_inv
    from public.book_invitations
   where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex')
   for update;

  -- Одинаковый ответ для несуществующего, просроченного и принятого токена.
  if not found or v_inv.accepted_at is not null or v_inv.expires_at <= now()
     or (v_inv.email is not null and v_inv.email <> v_mail) then
    raise exception 'invalid_invitation' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.books where id = v_inv.book_id and user_id = v_uid) then
    raise exception 'invalid_invitation' using errcode = 'P0002';
  end if;

  insert into public.book_collaborators (book_id, user_id, role, invited_by)
  values (v_inv.book_id, v_uid, v_inv.role, v_inv.invited_by)
  on conflict (book_id, user_id) do update set role = excluded.role;

  update public.book_invitations
     set accepted_at = now(), accepted_by = v_uid
   where id = v_inv.id;

  return v_inv.book_id;
end;
$$;

-- Список соавторов и ожидающих приглашений (только владелец).
create or replace function public.list_book_collaborators(p_book uuid)
returns table (kind text, id uuid, user_id uuid, email text, role text,
               created_at timestamptz, expires_at timestamptz)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.books b
                  where b.id = p_book and b.user_id = (select auth.uid())) then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  return query
    select 'member'::text, null::uuid, c.user_id, u.email::text, c.role,
           c.created_at, null::timestamptz
      from public.book_collaborators c
      join auth.users u on u.id = c.user_id
     where c.book_id = p_book
    union all
    select 'invitation'::text, i.id, null::uuid, i.email, i.role,
           i.created_at, i.expires_at
      from public.book_invitations i
     where i.book_id = p_book and i.accepted_at is null and i.expires_at > now()
     order by 1, 6;
end;
$$;

-- Убрать соавтора (владелец) или выйти самому.
create or replace function public.remove_book_collaborator(p_book uuid, p_user uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if p_user is distinct from v_uid
     and not exists (select 1 from public.books where id = p_book and user_id = v_uid) then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  delete from public.book_collaborators where book_id = p_book and user_id = p_user;
end;
$$;

-- Отозвать ожидающее приглашение (владелец).
create or replace function public.revoke_book_invitation(p_invitation uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.book_invitations i
   using public.books b
   where i.id = p_invitation and b.id = i.book_id
     and b.user_id = (select auth.uid()) and i.accepted_at is null;
end;
$$;

revoke all on function
  public.create_book_invitation(uuid, text, text),
  public.accept_book_invitation(text),
  public.list_book_collaborators(uuid),
  public.remove_book_collaborator(uuid, uuid),
  public.revoke_book_invitation(uuid)
from public, anon;
grant execute on function
  public.create_book_invitation(uuid, text, text),
  public.accept_book_invitation(text),
  public.list_book_collaborators(uuid),
  public.remove_book_collaborator(uuid, uuid),
  public.revoke_book_invitation(uuid)
to authenticated;
