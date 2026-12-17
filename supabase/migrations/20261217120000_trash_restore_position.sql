-- B-51: возврат главы из корзины на прежнее место.
--
-- Триггер keep_deleted_chapter сохраняет id соседних глав на момент удаления (placement: prev_chapter_id,
-- next_chapter_id). При восстановлении restore_deleted_chapter ставит главу сразу после прежней
-- предыдущей главы (или перед следующей, если предыдущую тоже удалили) — даже если порядок глав
-- после удаления меняли. Если соседних глав уже нет, клиент спрашивает место и передаёт p_position
-- (0-based индекс). Без p_position и без живых соседей (включая старые снимки и старый клиент)
-- глава встаёт в конец книги, как раньше.
--
-- Не применять в проде без разрешения владельца. Миграцию нужно применить до мержа PR в main.
-- Проверка: supabase/tests/deleted_chapters.sql, supabase/tests/deleted_chapters_position.sql, npm run db:replay.
--
-- ROLLBACK: выполнить drop function public.list_deleted_chapters(uuid), public.restore_deleted_chapter(uuid, integer)
--           и заново создать keep_deleted_chapter, list_deleted_chapters и restore_deleted_chapter (и их GRANT/REVOKE)
--           из 20261213120000_deleted_chapters.sql.

create or replace function private.keep_deleted_chapter()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_prev_id uuid;
  v_next_id uuid;
begin
  -- Книгу уже удалили (она или аккаунт): каскад не должен копить корзину.
  if not exists (select 1 from public.books b where b.id = old.book_id) then
    return old;
  end if;

  -- Соседи в текущем порядке глав (position, created_at, id).
  select c.id into v_prev_id
    from public.chapters c
   where c.book_id = old.book_id
     and c.id <> old.id
     and (c.position, c.created_at, c.id) < (old.position, old.created_at, old.id)
   order by c.position desc, c.created_at desc, c.id desc
   limit 1;

  select c.id into v_next_id
    from public.chapters c
   where c.book_id = old.book_id
     and c.id <> old.id
     and (c.position, c.created_at, c.id) > (old.position, old.created_at, old.id)
   order by c.position asc, c.created_at asc, c.id asc
   limit 1;

  insert into public.deleted_chapters (book_id, chapter_id, title, words, deleted_by, snapshot)
  values (
    old.book_id, old.id, old.title, old.words, (select auth.uid()),
    jsonb_build_object(
      'chapter', to_jsonb(old),
      'placement', jsonb_build_object(
        'prev_chapter_id', v_prev_id,
        'next_chapter_id', v_next_id
      ),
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

-- Расширяем возвращаемые колонки списком id соседей; старый клиент лишние поля игнорирует.
drop function if exists public.list_deleted_chapters(uuid);

create function public.list_deleted_chapters(p_book uuid)
returns table (
  id uuid,
  chapter_id uuid,
  title text,
  words integer,
  deleted_at timestamptz,
  prev_chapter_id uuid,
  next_chapter_id uuid
)
language sql stable security definer
set search_path = ''
as $$
  select d.id,
         d.chapter_id,
         d.title,
         d.words,
         d.deleted_at,
         nullif(d.snapshot #>> '{placement,prev_chapter_id}', '')::uuid as prev_chapter_id,
         nullif(d.snapshot #>> '{placement,next_chapter_id}', '')::uuid as next_chapter_id
    from public.deleted_chapters d
   where d.book_id = p_book
     and private.can_edit_book(p_book)
     and d.deleted_at > now() - interval '30 days'
   order by d.deleted_at desc
$$;

-- Заменяем одноаргументную версию на версию с необязательным p_position,
-- чтобы вызов старого клиента restore_deleted_chapter(p_id) оставался однозначным.
drop function if exists public.restore_deleted_chapter(uuid);

create function public.restore_deleted_chapter(p_id uuid, p_position integer default null)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  d public.deleted_chapters;
  rec public.chapters;
  v_owner uuid;
  v_ids uuid[];
  v_count integer;
  v_prev_id uuid;
  v_next_id uuid;
  v_prev_idx integer;
  v_next_idx integer;
  v_slot integer;
begin
  select * into d from public.deleted_chapters where id = p_id for update;
  if not found or not private.can_edit_book(d.book_id)
     or d.deleted_at <= now() - interval '30 days' then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.chapters c where c.id = d.chapter_id) then
    raise exception 'chapter_exists' using errcode = 'P0001';
  end if;

  -- Сериализуем одновременные восстановления в одну книгу (в т.ч. в пустую) и лочим строки глав по id.
  perform pg_advisory_xact_lock(hashtextextended(d.book_id::text, 0));
  perform 1 from public.chapters c where c.book_id = d.book_id order by c.id for update;

  select coalesce(
           array_agg(c.id order by c.position asc, c.created_at asc, c.id asc),
           '{}'::uuid[]
         )
    into v_ids
    from public.chapters c
   where c.book_id = d.book_id;

  v_count := coalesce(array_length(v_ids, 1), 0);

  if p_position is not null then
    v_slot := greatest(0, least(p_position, v_count));
  else
    v_prev_id := nullif(d.snapshot #>> '{placement,prev_chapter_id}', '')::uuid;
    v_next_id := nullif(d.snapshot #>> '{placement,next_chapter_id}', '')::uuid;
    v_prev_idx := case when v_prev_id is not null then array_position(v_ids, v_prev_id) end;
    v_next_idx := case when v_next_id is not null then array_position(v_ids, v_next_id) end;

    if v_prev_idx is not null then
      v_slot := v_prev_idx;
    elsif v_next_idx is not null then
      v_slot := v_next_idx - 1;
    else
      v_slot := v_count;
    end if;
  end if;

  -- Освобождаем слот v_slot и выравниваем позиции вокруг него, не трогая неизменившиеся строки.
  update public.chapters c
     set position = s.new_pos
    from (
      select u.id,
             case when u.ord <= v_slot then (u.ord - 1)::integer else u.ord::integer end as new_pos
        from unnest(v_ids) with ordinality as u(id, ord)
    ) s
   where c.id = s.id
     and c.position is distinct from s.new_pos;

  rec := jsonb_populate_record(null::public.chapters, d.snapshot -> 'chapter');
  rec.position := v_slot;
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

revoke all on function public.list_deleted_chapters(uuid), public.restore_deleted_chapter(uuid, integer)
  from public, anon;
grant execute on function public.list_deleted_chapters(uuid), public.restore_deleted_chapter(uuid, integer)
  to authenticated;
