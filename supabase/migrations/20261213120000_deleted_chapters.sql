-- F-17: корзина удалённых глав.
-- Перед удалением главы триггер кладёт её снимок (сама глава, версии, привязки персонажей,
-- ссылки заметок/событий) в deleted_chapters. Вернуть можно в течение 30 дней через RPC.
-- Остальной код глав не меняется: из chapters глава исчезает сразу.

create table if not exists public.deleted_chapters (
  id          uuid primary key default gen_random_uuid(),
  -- Удаление книги (в том числе каскадом от аккаунта) уносит и её корзину.
  book_id     uuid not null references public.books(id) on delete cascade,
  chapter_id  uuid not null,
  title       text not null,
  words       integer not null default 0,
  -- Без внешнего ключа: аккаунт могут удалить раньше, чем истечёт срок хранения.
  deleted_by  uuid,
  deleted_at  timestamptz not null default now(),
  snapshot    jsonb not null
);

create index if not exists deleted_chapters_book_idx on public.deleted_chapters (book_id, deleted_at desc);
create index if not exists deleted_chapters_deleted_at_idx on public.deleted_chapters (deleted_at);

-- Прямого доступа нет: только RPC ниже (политик нет, права отозваны).
alter table public.deleted_chapters enable row level security;
revoke all on public.deleted_chapters from public, anon, authenticated;

-- Снимок. Читает связанные таблицы до каскада, поэтому BEFORE DELETE.
create or replace function private.keep_deleted_chapter()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  -- Книгу уже удалили (она или аккаунт): каскад не должен копить корзину.
  if not exists (select 1 from public.books b where b.id = old.book_id) then
    return old;
  end if;

  insert into public.deleted_chapters (book_id, chapter_id, title, words, deleted_by, snapshot)
  values (
    old.book_id, old.id, old.title, old.words, (select auth.uid()),
    jsonb_build_object(
      'chapter', to_jsonb(old),
      'versions', coalesce((
        select jsonb_agg(to_jsonb(v)) from public.chapter_versions v where v.chapter_id = old.id
      ), '[]'::jsonb),
      'characters', coalesce((
        select jsonb_agg(to_jsonb(cc)) from public.chapter_characters cc where cc.chapter_id = old.id
      ), '[]'::jsonb),
      'refs', jsonb_build_object(
        'notes', coalesce((
          select jsonb_agg(n.id) from public.notes n where n.chapter_id = old.id
        ), '[]'::jsonb),
        'timeline_events', coalesce((
          select jsonb_agg(t.id) from public.timeline_events t where t.chapter_id = old.id
        ), '[]'::jsonb),
        'relationship_events', coalesce((
          select jsonb_agg(r.id) from public.character_relationship_events r where r.chapter_id = old.id
        ), '[]'::jsonb)
      )
    )
  );
  return old;
end;
$$;

revoke all on function private.keep_deleted_chapter() from public, anon, authenticated;

drop trigger if exists keep_deleted_chapter on public.chapters;
create trigger keep_deleted_chapter
  before delete on public.chapters
  for each row execute function private.keep_deleted_chapter();

-- Список: без текста. Недоступно тем, кто не может править книгу (читатель, посторонний).
create or replace function public.list_deleted_chapters(p_book uuid)
returns table (id uuid, chapter_id uuid, title text, words integer, deleted_at timestamptz)
language sql stable security definer
set search_path = ''
as $$
  select d.id, d.chapter_id, d.title, d.words, d.deleted_at
    from public.deleted_chapters d
   where d.book_id = p_book
     and private.can_edit_book(p_book)
     and d.deleted_at > now() - interval '30 days'
   order by d.deleted_at desc
$$;

-- Возврат: глава с прежним id, версии, привязки персонажей, ссылки заметок и событий.
-- Позиция — в конец книги: прежнее место уже занято. Автором строки станет вернувший
-- (так работает private.set_user_id).
create or replace function public.restore_deleted_chapter(p_id uuid)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  d public.deleted_chapters;
  rec public.chapters;
  v_owner uuid;
begin
  select * into d from public.deleted_chapters where id = p_id for update;
  if not found or not private.can_edit_book(d.book_id)
     or d.deleted_at <= now() - interval '30 days' then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.chapters c where c.id = d.chapter_id) then
    raise exception 'chapter_exists' using errcode = 'P0001';
  end if;

  rec := jsonb_populate_record(null::public.chapters, d.snapshot -> 'chapter');
  rec.position := coalesce((select max(c.position) + 1 from public.chapters c where c.book_id = d.book_id), 0);
  insert into public.chapters values (rec.*);

  -- Версии вставляются от старых к новым: триггер дедупликации сравнивает автокопию
  -- с самой свежей уже вставленной. Автор версии мог удалить аккаунт, пока глава лежала
  -- в корзине: такая версия переходит владельцу книги (как hand_rows_to_book_owner).
  select b.user_id into v_owner from public.books b where b.id = d.book_id;
  insert into public.chapter_versions
  select v.* from jsonb_populate_recordset(null::public.chapter_versions, coalesce((
    select jsonb_agg(
             case when exists (select 1 from auth.users u where u.id = (x ->> 'user_id')::uuid) then x
                  else x || jsonb_build_object('user_id', v_owner) end
             order by (x ->> 'created_at')::timestamptz)
      from jsonb_array_elements(d.snapshot -> 'versions') x
  ), '[]'::jsonb)) v;

  -- Персонаж мог быть удалён, пока глава лежала в корзине.
  insert into public.chapter_characters
  select cc.* from jsonb_populate_recordset(null::public.chapter_characters, d.snapshot -> 'characters') cc
   where exists (select 1 from public.characters ch where ch.id = cc.character_id)
  on conflict do nothing;

  -- Только то, что до сих пор ни к чему не привязано: чужую перепривязку не трогаем.
  update public.notes n set chapter_id = d.chapter_id
   where n.book_id = d.book_id and n.chapter_id is null
     and n.id in (select (x)::uuid from jsonb_array_elements_text(d.snapshot #> '{refs,notes}') x);
  update public.timeline_events t set chapter_id = d.chapter_id
   where t.book_id = d.book_id and t.chapter_id is null
     and t.id in (select (x)::uuid from jsonb_array_elements_text(d.snapshot #> '{refs,timeline_events}') x);
  update public.character_relationship_events r set chapter_id = d.chapter_id
   where r.book_id = d.book_id and r.chapter_id is null
     and r.id in (select (x)::uuid from jsonb_array_elements_text(d.snapshot #> '{refs,relationship_events}') x)
     and not exists (
       select 1 from public.character_relationship_events o
        where o.relationship_id = r.relationship_id and o.chapter_id = d.chapter_id
     );

  delete from public.deleted_chapters where id = d.id;
  return d.chapter_id;
end;
$$;

-- «Навсегда» — только владелец книги.
create or replace function public.purge_deleted_chapter(p_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_book uuid;
begin
  select book_id into v_book from public.deleted_chapters where id = p_id;
  if v_book is null or not private.can_edit_book(v_book) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if private.book_role(v_book) is distinct from 'owner' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.deleted_chapters where id = p_id;
end;
$$;

revoke all on function public.list_deleted_chapters(uuid), public.restore_deleted_chapter(uuid),
  public.purge_deleted_chapter(uuid) from public, anon;
grant execute on function public.list_deleted_chapters(uuid), public.restore_deleted_chapter(uuid),
  public.purge_deleted_chapter(uuid) to authenticated;

-- Срок хранения — 30 дней.
create or replace function private.cleanup_deleted_chapters()
returns void
language sql security definer
set search_path = ''
as $$
  delete from public.deleted_chapters where deleted_at < now() - interval '30 days'
$$;

revoke all on function private.cleanup_deleted_chapters() from public, anon, authenticated;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'deleted-chapters-cleanup',
      '20 3 * * *',
      $job$select private.cleanup_deleted_chapters()$job$
    );
  else
    raise notice 'pg_cron not installed — deleted chapters cleanup not scheduled';
  end if;
end
$cron$;
