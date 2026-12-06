-- F-1, этап 1б: RPC и триггеры под роль editor: прогресс письма (статистика принадлежит владельцу книги),
-- порядок заметок и событий, автор строки при вставке.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/book_collaborators_rpc.sql.

create or replace function public.record_writing_progress(p_book_id uuid, p_date date, p_doc_kind text, p_doc_id uuid, p_delta integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user_id        uuid;
  v_owner          uuid;
  v_book_words     integer;
  v_imported_words integer;
  v_written_words  integer;
  v_snap_words     integer;
  v_snap_written   integer;
  v_legacy_written integer;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  if p_doc_kind is null or p_doc_kind not in ('chapter', 'draft') then
    raise exception 'invalid doc_kind' using errcode = '22023';
  end if;

  if p_date is null or p_date < (current_date - 2) or p_date > (current_date + 2) then
    raise exception 'invalid date' using errcode = '22023';
  end if;

  if p_delta is null or p_delta < -500000 or p_delta > 500000 then
    raise exception 'invalid delta' using errcode = '22023';
  end if;

  -- Писать прогресс может владелец и редактор; строки статистики принадлежат владельцу книги.
  if not private.can_edit_book(p_book_id) then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  select user_id into v_owner from public.books where id = p_book_id;

  if p_doc_kind = 'chapter' then
    if not exists (
      select 1 from public.chapters
      where id = p_doc_id and book_id = p_book_id
    ) then
      raise exception 'unauthorized' using errcode = '42501';
    end if;
  else
    if not exists (
      select 1 from public.draft_scenes
      where id = p_doc_id and book_id = p_book_id
    ) then
      raise exception 'unauthorized' using errcode = '42501';
    end if;
  end if;

  if p_delta = 0 then
    select coalesce(sum(greatest(0, net_delta)), 0)::integer
      into v_written_words
    from public.writing_daily_progress
    where book_id = p_book_id and date = p_date;
    return v_written_words;
  end if;

  -- Сериализуем агрегацию по (book_id, date), чтобы одновременные сохранения
  -- двух глав (например, в Split-режиме) не перезаписали written_words и words друг друга.
  perform pg_advisory_xact_lock(hashtext(p_book_id::text || ':' || p_date::text));

  -- Читаем актуальный books.words уже под блокировкой, чтобы не перезаписать более свежий объём.
  select words, coalesce(imported_words, 0)
    into v_book_words, v_imported_words
  from public.books
  where id = p_book_id;

  if not found then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  -- Бесшовный перенос домиграционного прогресса в день деплоя миграции:
  -- если за (book_id, date) в writing_daily_progress ещё нет записей, но в writing_snapshots
  -- уже зафиксированы слова за этот день (до миграции), переносим их в служебную строку 'legacy',
  -- чтобы первая пост-миграционная правка не обнулила написанное ранее сегодня.
  if not exists (
    select 1 from public.writing_daily_progress
    where book_id = p_book_id and date = p_date
  ) then
    select words, written_words
      into v_snap_words, v_snap_written
    from public.writing_snapshots
    where book_id = p_book_id and date = p_date;

    if found then
      v_legacy_written := coalesce(
        v_snap_written,
        greatest(
          0,
          v_snap_words - coalesce(
            (
              select s.words
              from public.writing_snapshots s
              where s.book_id = p_book_id
                and s.date < p_date
              order by s.date desc
              limit 1
            ),
            v_imported_words
          )
        )
      );

      if v_legacy_written > 0 then
        insert into public.writing_daily_progress (
          book_id, user_id, date, doc_kind, doc_id, net_delta, updated_at
        )
        values (
          p_book_id, v_owner, p_date, 'legacy', '00000000-0000-0000-0000-000000000000'::uuid, v_legacy_written, now()
        )
        on conflict (book_id, date, doc_kind, doc_id) do nothing;
      end if;
    end if;
  end if;

  insert into public.writing_daily_progress (
    book_id, user_id, date, doc_kind, doc_id, net_delta, updated_at
  )
  values (
    p_book_id, v_owner, p_date, p_doc_kind, p_doc_id, p_delta, now()
  )
  on conflict (book_id, date, doc_kind, doc_id) do update
    set net_delta  = public.writing_daily_progress.net_delta + excluded.net_delta,
        updated_at = now();

  select coalesce(sum(greatest(0, net_delta)), 0)::integer
    into v_written_words
  from public.writing_daily_progress
  where book_id = p_book_id and date = p_date;

  insert into public.writing_snapshots (book_id, user_id, date, words, written_words)
  values (p_book_id, v_owner, p_date, v_book_words, v_written_words)
  on conflict (book_id, date) do update
    set words         = excluded.words,
        written_words = excluded.written_words;

  return v_written_words;
end;
$function$;


create or replace function public.record_writing_progress_once(
  p_book_id uuid, p_date date, p_doc_kind text, p_doc_id uuid, p_delta integer, p_operation_id uuid
) returns integer
language plpgsql security definer
set search_path to ''
as $function$
declare
  v_delta integer := p_delta;
begin
  if not private.can_edit_book(p_book_id) then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if p_operation_id is null or p_date is null then
    raise exception 'operation id and date required' using errcode = '22023';
  end if;

  -- The original RPC accepts dates up to two days back. Expire receipts only
  -- after even a fresh submission for that day would be rejected.
  delete from private.writing_progress_receipts
    where book_id = p_book_id and date < current_date - 2;
  insert into private.writing_progress_receipts (book_id, date, operation_id)
    values (p_book_id, p_date, p_operation_id)
    on conflict do nothing;
  if not found then
    v_delta := 0;
  end if;

  -- The existing RPC checks document ownership on both paths, validates the date,
  -- and returns the current day's total when the delta is zero.
  return public.record_writing_progress(p_book_id, p_date, p_doc_kind, p_doc_id, v_delta);
end;
$function$;

create or replace function public.reorder_notes(updates jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  note_ids uuid[];
  unauthorized_count int;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;
  IF updates IS NULL OR jsonb_typeof(updates) <> 'array' OR jsonb_array_length(updates) = 0 THEN
    RETURN;
  END IF;

  SELECT array_agg((item->>'id')::uuid)
    INTO note_ids
    FROM jsonb_array_elements(updates) AS item;

  SELECT count(*)
    INTO unauthorized_count
    FROM unnest(note_ids) AS nid
   WHERE NOT EXISTS (SELECT 1 FROM public.notes nt WHERE nt.id = nid AND private.can_edit_book(nt.book_id));

  IF unauthorized_count > 0 THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;

  UPDATE public.notes AS n
     SET position = (item->>'position')::int
    FROM jsonb_array_elements(updates) AS item
   WHERE n.id = (item->>'id')::uuid
     AND private.can_edit_book(n.book_id);
END;
$function$;

create or replace function public.reorder_timeline_events(updates jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  event_ids uuid[];
  unauthorized_count int;
BEGIN
  IF jsonb_array_length(updates) = 0 THEN
    RETURN;
  END IF;

  SELECT array_agg((item->>'id')::uuid)
  INTO event_ids
  FROM jsonb_array_elements(updates) AS item;

  -- Каждый ID должен принадлежать вызывающему пользователю
  SELECT COUNT(*)
  INTO unauthorized_count
  FROM unnest(event_ids) AS eid
  WHERE NOT EXISTS (
    SELECT 1 FROM timeline_events te2
    WHERE te2.id = eid AND private.can_edit_book(te2.book_id)
  );

  IF unauthorized_count > 0 THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;

  -- Один батч-апдейт вместо N запросов
  UPDATE timeline_events AS te
  SET position = (item->>'position')::int
  FROM jsonb_array_elements(updates) AS item
  WHERE te.id = (item->>'id')::uuid;
END;
$function$;


-- Автор строки при вставке — всегда вызывающий (RPC вроде sync_character_chapters
-- вставляет строки с user_id создателя героя, а не редактора).
create or replace function private.set_user_id()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.user_id := coalesce((select auth.uid()), new.user_id);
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
    execute format('drop trigger if exists set_user_id on public.%I', t);
    execute format('create trigger set_user_id before insert on public.%I
      for each row execute function private.set_user_id()', t);
  end loop;
end $$;
