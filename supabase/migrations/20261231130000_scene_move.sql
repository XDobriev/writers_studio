-- Перенос свободной сцены в рукопись и перенумерация глав — одной транзакцией (B-75, B-77).
-- Было: запись главы и удаление сцены шли отдельными запросами; после сбоя между ними повтор дублировал текст
-- или главу, а сбой одного из запросов перенумерации оставлял главы с одинаковыми номерами.
--   insert_draft_scene  — дописать сцену в главу и убрать её из черновиков;
--   convert_draft_scene — сделать из сцены главу, сдвинуть порядок и номера остальных, убрать её из черновиков;
--   rename_chapters     — новые названия нескольких глав, все или ни одного. С полем from (название, которое видел
--                         автор) отказывает, если главу за это время переименовали: чужое название не затирается.
-- Пустой ответ двух первых: сцена изменилась после чтения или её уже нет, ничего не записано.
-- Права — RLS вызывающего (SECURITY INVOKER). Данные миграция не меняет.
-- Применить в проде ДО мержа клиента, с разрешения владельца. Проверка: supabase/tests/scene_move.sql.
-- ROLLBACK (после отката клиента): drop function public.insert_draft_scene(uuid, timestamptz, uuid, timestamptz, text, integer);
--   drop function public.convert_draft_scene(uuid, timestamptz, uuid, text, integer, integer, jsonb, jsonb);
--   drop function public.rename_chapters(jsonb);

create function public.rename_chapters(updates jsonb)
returns void
language plpgsql
set search_path = ''
as $$
begin
  -- Один порядок блокировок: две перенумерации разом не ждут друг друга по кругу.
  perform 1
     from public.chapters c
    where c.id in (select (item ->> 'id')::uuid from jsonb_array_elements(updates) as item)
    order by c.id
      for update;

  if exists (
    select 1
      from jsonb_array_elements(updates) as item
      join public.chapters c on c.id = (item ->> 'id')::uuid
     where c.title <> (item ->> 'from') and c.title <> (item ->> 'title')
  ) then
    raise exception 'Главы только что переименовали в другом окне или у соавтора. Проверьте список и повторите.';
  end if;

  update public.chapters as c
     set title = item ->> 'title'
    from jsonb_array_elements(updates) as item
   where c.id = (item ->> 'id')::uuid
     and c.title is distinct from (item ->> 'title');
end;
$$;

create function public.insert_draft_scene(
  p_scene_id           uuid,
  p_scene_updated_at   timestamptz,
  p_chapter_id         uuid,
  p_chapter_updated_at timestamptz,
  p_content            text,
  p_words              integer
)
returns setof public.chapters
language plpgsql
set search_path = ''
as $$
declare
  v_book uuid;
begin
  delete from public.draft_scenes
   where id = p_scene_id and updated_at = p_scene_updated_at
  returning book_id into v_book;
  if not found then
    return;
  end if;

  return query
    update public.chapters
       set content = p_content, words = p_words
     where id = p_chapter_id and book_id = v_book and updated_at = p_chapter_updated_at
    returning *;
  if not found then
    -- Ошибка возвращает и сцену.
    raise exception 'Главу изменили или удалили, пока шла запись. Повторите ещё раз.';
  end if;
end;
$$;

create function public.convert_draft_scene(
  p_scene_id         uuid,
  p_scene_updated_at timestamptz,
  p_chapter_id       uuid,
  p_title            text,
  p_words            integer,
  p_position         integer,
  p_positions        jsonb,
  p_titles           jsonb
)
returns setof public.chapters
language plpgsql
set search_path = ''
as $$
declare
  v_scene public.draft_scenes%rowtype;
begin
  -- Замок книги первым, как в reorder_chapters и возврате из корзины: иначе они ждали бы друг друга.
  perform pg_advisory_xact_lock(hashtextextended(s.book_id::text, 0))
     from public.draft_scenes s
    where s.id = p_scene_id;
  -- Затем главы: автосохранение держит свою главу и ждёт строку книги, а вставка ниже взяла бы их наоборот.
  perform 1
     from public.chapters c
     join public.draft_scenes s on s.book_id = c.book_id
    where s.id = p_scene_id
    order by c.id
      for update of c;

  delete from public.draft_scenes
   where id = p_scene_id and updated_at = p_scene_updated_at
  returning * into v_scene;
  if not found then
    return;
  end if;

  return query
    insert into public.chapters (id, book_id, user_id, title, content, words, position)
    values (p_chapter_id, v_scene.book_id, v_scene.user_id, p_title, v_scene.content, p_words, p_position)
    returning *;

  perform public.reorder_chapters(p_positions);
  perform public.rename_chapters(p_titles);
end;
$$;

revoke all on function public.rename_chapters(jsonb),
  public.insert_draft_scene(uuid, timestamptz, uuid, timestamptz, text, integer),
  public.convert_draft_scene(uuid, timestamptz, uuid, text, integer, integer, jsonb, jsonb)
  from public, anon;
grant execute on function public.rename_chapters(jsonb),
  public.insert_draft_scene(uuid, timestamptz, uuid, timestamptz, text, integer),
  public.convert_draft_scene(uuid, timestamptz, uuid, text, integer, integer, jsonb, jsonb)
  to authenticated;
