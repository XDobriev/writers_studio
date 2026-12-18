-- B-51 hardening: защита возврата главы из корзины от гонок владельца и редактора.
--
-- 1. restore_deleted_chapter: проверка chapter_exists перенесена ПОСЛЕ pg_advisory_xact_lock
--    и блокировки строк chapters — одновременный возврат двух снимков одной главы (или гонка
--    с созданием) даёт понятный chapter_exists (P0001), а не сырой 23505.
-- 2. restore_deleted_chapter(..., p_require_anchor boolean default false): если p_position не задан,
--    книга не пуста, а оба прежних соседа уже удалены другим участником, при p_require_anchor = true
--    возвращает anchor_missing (P0001), чтобы клиент перечитал главы и спросил место, а не ставил
--    главу молча в конец. Вызовы с 1 и 2 аргументами сохраняют прежнее поведение.
-- 3. reorder_chapters: берёт тот же pg_advisory_xact_lock по book_id (в порядке book_id) и лочит
--    строки chapters в порядке id перед обновлением, исключая взаимоблокировки с restore_deleted_chapter.
--
-- Не применять в проде без разрешения владельца. Миграцию нужно применить до мержа PR в main.
-- Проверка: supabase/tests/deleted_chapters.sql, supabase/tests/deleted_chapters_position.sql,
--           supabase/tests/deleted_chapters_hardening.sql, npm run db:replay.
--
-- ROLLBACK: выполнить drop function public.restore_deleted_chapter(uuid, integer, boolean),
--           восстановить restore_deleted_chapter(uuid, integer) из 20261217120000_trash_restore_position.sql
--           и reorder_chapters(jsonb) из 20261206190000_book_collaborators.sql (вместе с GRANT/REVOKE).

create or replace function public.restore_deleted_chapter(
  p_id uuid,
  p_position integer,
  p_require_anchor boolean
)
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

  -- Сериализуем одновременные восстановления и перестановки в одну книгу (в т.ч. в пустую)
  -- и лочим строки глав по id до проверки chapter_exists, чтобы исключить TOCTOU.
  perform pg_advisory_xact_lock(hashtextextended(d.book_id::text, 0));
  perform 1 from public.chapters c where c.book_id = d.book_id order by c.id for update;

  if exists (select 1 from public.chapters c where c.id = d.chapter_id) then
    raise exception 'chapter_exists' using errcode = 'P0001';
  end if;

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
    elsif p_require_anchor and v_count > 0 then
      raise exception 'anchor_missing' using errcode = 'P0001';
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

revoke all on function public.restore_deleted_chapter(uuid, integer, boolean) from public, anon;
grant execute on function public.restore_deleted_chapter(uuid, integer, boolean) to authenticated;

-- Совместимость со старым клиентом и вызовами с 1–2 аргументами без DROP FUNCTION.
create or replace function public.restore_deleted_chapter(
  p_id uuid,
  p_position integer default null
)
returns uuid
language sql security invoker
set search_path = ''
as $$
  select public.restore_deleted_chapter(p_id, p_position, false);
$$;

revoke all on function public.restore_deleted_chapter(uuid, integer) from public, anon;
grant execute on function public.restore_deleted_chapter(uuid, integer) to authenticated;

-- Согласуем блокировки reorder_chapters с restore_deleted_chapter:
-- сначала проверка прав, затем advisory lock по book_id и блокировка строк chapters по id.
create or replace function public.reorder_chapters(updates jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  chapter_ids uuid[];
  unauthorized_count int;
begin
  if updates is null or jsonb_array_length(updates) = 0 then
    return;
  end if;

  select array_agg((item ->> 'id')::uuid)
    into chapter_ids
    from jsonb_array_elements(updates) as item;

  select count(*)
    into unauthorized_count
    from unnest(chapter_ids) as cid
   where not private.can_edit_chapter(cid);

  if unauthorized_count > 0 then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(b.book_id::text, 0))
     from (
       select distinct c.book_id
         from public.chapters c
        where c.id = any(chapter_ids)
        order by c.book_id
     ) b;

  perform 1
     from public.chapters c
    where c.id = any(chapter_ids)
    order by c.id
      for update;

  update public.chapters as c
     set position = (item ->> 'position')::int
    from jsonb_array_elements(updates) as item
   where c.id = (item ->> 'id')::uuid
     and c.position is distinct from (item ->> 'position')::int;
end;
$$;

revoke all on function public.reorder_chapters(jsonb) from public, anon;
grant execute on function public.reorder_chapters(jsonb) to authenticated;
