-- Картинка из корзины глав не считается ничьей (ревью F-17 × T-35).
--
-- Удалённая глава и её версии лежат в public.deleted_chapters.snapshot, а очистка файлов книги
-- (20261211180000) смотрела только chapters, draft_scenes и chapter_versions. Если удалить книгу,
-- картинку из которой использует лишь глава в корзине другой книги, файл удалялся, и возвращённая
-- глава оставалась с битой картинкой. Мест два: сама проверка ссылок и быстрая предпроверка в
-- триггере удаления книги, которая при «ссылок нет» проверку не вызывает.
--
-- Остальное в обеих функциях не менялось. Права на них сохраняются: create or replace.
--
-- Не применять в проде без разрешения владельца.
-- Проверка: supabase/tests/book_storage_cleanup.sql и npm run db:replay.
--
-- ROLLBACK: заново выполнить обе функции из 20261211180000_book_storage_cleanup.sql.

create or replace function private.is_storage_object_referenced(
  p_bucket text,
  p_name text,
  p_exclude_book uuid default null
) returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_bucket is null or p_name is null or p_name = '' then
    return true;
  end if;

  if p_bucket = 'chapter-images' then
    return exists (
      select 1 from public.chapters c
       where c.book_id is distinct from p_exclude_book
         and c.content is not null
         and pg_catalog.strpos(c.content, '/chapter-images/') > 0
         and private.html_references_chapter_image(c.content, p_name)
    ) or exists (
      select 1 from public.draft_scenes d
       where d.book_id is distinct from p_exclude_book
         and d.content is not null
         and pg_catalog.strpos(d.content, '/chapter-images/') > 0
         and private.html_references_chapter_image(d.content, p_name)
    ) or exists (
      select 1
        from public.chapter_versions v
        join public.chapters c on c.id = v.chapter_id
       where c.book_id is distinct from p_exclude_book
         and v.content is not null
         and pg_catalog.strpos(v.content, '/chapter-images/') > 0
         and private.html_references_chapter_image(v.content, p_name)
    ) or exists (
      select 1 from public.deleted_chapters t
       where t.book_id is distinct from p_exclude_book
         and pg_catalog.strpos(t.snapshot::text, '/chapter-images/') > 0
         and (
           private.html_references_chapter_image(t.snapshot -> 'chapter' ->> 'content', p_name)
           or exists (
             select 1 from pg_catalog.jsonb_array_elements(t.snapshot -> 'versions') as tv(item)
              where private.html_references_chapter_image(tv.item ->> 'content', p_name)
           )
         )
    );
  elsif p_bucket = 'map-backgrounds' then
    return exists (
      select 1 from public.books b
       where b.id is distinct from p_exclude_book
         and b.map_bg_url is not null
         and b.map_bg_url <> ''
         and private.storage_path_from_url(b.map_bg_url, 'map-backgrounds') = p_name
    );
  elsif p_bucket = 'character-avatars' then
    return exists (
      select 1 from public.characters ch
       where ch.book_id is distinct from p_exclude_book
         and ch.avatar_url is not null
         and ch.avatar_url <> ''
         and private.storage_path_from_url(ch.avatar_url, 'character-avatars') = p_name
    );
  elsif p_bucket = 'book-covers' then
    return exists (
      select 1 from public.books b
       where b.id is distinct from p_exclude_book
         and b.cover is not null
         and b.cover <> ''
         and private.storage_path_from_url(b.cover, 'book-covers') = p_name
    );
  end if;

  return true;
end;
$$;

create or replace function private.enqueue_book_storage_cleanup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_has_ext_ch_refs   boolean := false;
  v_has_upper_book_id boolean := false;
  v_book_seg          text := '/' || old.id::text || '/';
  v_ch_names          text[];
  v_char_ids          uuid[];
  v_cover_path        text;
begin
  begin
    -- Подчищаем устаревшие записи очереди владельца (и pending_delete = true, и
    -- lock-записи с pending_delete = false) только когда объекта уже нет в storage.objects:
    -- пока файл жив, запись держит owner_id-лок от UUID-reuse и право владельца на дочистку.
    delete from private.book_storage_cleanup q
     where q.owner_id = old.user_id
       and q.created_at < pg_catalog.now() - interval '30 days'
       and not exists (
         select 1 from storage.objects o
          where o.bucket_id = q.bucket_id and o.name = q.object_name
       );

    -- 1) chapter-images: файлы любого автора (<user_id>/<book_id>/…),
    -- включая текущих и ранее убранных соавторов. Один проход по storage.objects.
    -- Используемые другими книгами файлы фиксируются с pending_delete = false,
    -- чтобы закрыть захват их доступа через переиспользование UUID удалённой книги.
    select pg_catalog.array_agg(o.name)
      into v_ch_names
      from storage.objects o
     where o.bucket_id = 'chapter-images'
       and pg_catalog.strpos(pg_catalog.lower(o.name), v_book_seg) > 0
       and private.storage_path_book_id(o.name) = old.id;

    if coalesce(pg_catalog.array_length(v_ch_names, 1), 0) > 0 then
      v_has_upper_book_id := exists (
        select 1
          from pg_catalog.unnest(v_ch_names) as u(name)
         where pg_catalog.split_part(u.name, '/', 2) <> old.id::text
      );

      -- Быстрая предпроверка: упоминается ли book_id вместе с /chapter-images/ в других книгах.
      -- Без lower(content) в обычном случае (lowercase UUID), чтобы не копировать TOASTed HTML.
      if v_has_upper_book_id then
        v_has_ext_ch_refs :=
          exists (
            select 1 from public.chapters c
             where c.book_id <> old.id
               and c.content is not null
               and pg_catalog.strpos(c.content, '/chapter-images/') > 0
               and pg_catalog.strpos(pg_catalog.lower(c.content), v_book_seg) > 0
          )
          or exists (
            select 1 from public.draft_scenes d
             where d.book_id <> old.id
               and d.content is not null
               and pg_catalog.strpos(d.content, '/chapter-images/') > 0
               and pg_catalog.strpos(pg_catalog.lower(d.content), v_book_seg) > 0
          )
          or exists (
            select 1
              from public.chapter_versions v
              join public.chapters c on c.id = v.chapter_id
             where c.book_id <> old.id
               and v.content is not null
               and pg_catalog.strpos(v.content, '/chapter-images/') > 0
               and pg_catalog.strpos(pg_catalog.lower(v.content), v_book_seg) > 0
          )
          or exists (
            select 1 from public.deleted_chapters t
             where t.book_id <> old.id
               and pg_catalog.strpos(t.snapshot::text, '/chapter-images/') > 0
               and pg_catalog.strpos(pg_catalog.lower(t.snapshot::text), v_book_seg) > 0
          );
      else
        v_has_ext_ch_refs :=
          exists (
            select 1 from public.chapters c
             where c.book_id <> old.id
               and c.content is not null
               and pg_catalog.strpos(c.content, '/chapter-images/') > 0
               and pg_catalog.strpos(c.content, v_book_seg) > 0
          )
          or exists (
            select 1 from public.draft_scenes d
             where d.book_id <> old.id
               and d.content is not null
               and pg_catalog.strpos(d.content, '/chapter-images/') > 0
               and pg_catalog.strpos(d.content, v_book_seg) > 0
          )
          or exists (
            select 1
              from public.chapter_versions v
              join public.chapters c on c.id = v.chapter_id
             where c.book_id <> old.id
               and v.content is not null
               and pg_catalog.strpos(v.content, '/chapter-images/') > 0
               and pg_catalog.strpos(v.content, v_book_seg) > 0
          )
          or exists (
            select 1 from public.deleted_chapters t
             where t.book_id <> old.id
               and pg_catalog.strpos(t.snapshot::text, '/chapter-images/') > 0
               and pg_catalog.strpos(t.snapshot::text, v_book_seg) > 0
          );
      end if;

      insert into private.book_storage_cleanup (book_id, owner_id, bucket_id, object_name, pending_delete)
      select old.id, old.user_id, 'chapter-images', u.name,
             (not v_has_ext_ch_refs or not private.is_storage_object_referenced('chapter-images', u.name, old.id))
        from pg_catalog.unnest(v_ch_names) as u(name)
      on conflict (bucket_id, object_name) do update
        set book_id        = excluded.book_id,
            owner_id       = excluded.owner_id,
            pending_delete = excluded.pending_delete,
            created_at     = pg_catalog.now()
       where private.book_storage_cleanup.owner_id = excluded.owner_id;
    end if;

    -- 2) map-backgrounds: собственный фон карты книги (pending_delete = false, если используется продолжением).
    insert into private.book_storage_cleanup (book_id, owner_id, bucket_id, object_name, pending_delete)
    select old.id, old.user_id, 'map-backgrounds', o.name,
           not private.is_storage_object_referenced('map-backgrounds', o.name, old.id)
      from storage.objects o
     where o.bucket_id = 'map-backgrounds'
       and pg_catalog.strpos(pg_catalog.lower(o.name), v_book_seg) > 0
       and private.storage_path_book_id(o.name) = old.id
    on conflict (bucket_id, object_name) do update
      set book_id        = excluded.book_id,
          owner_id       = excluded.owner_id,
          pending_delete = excluded.pending_delete,
          created_at     = pg_catalog.now()
     where private.book_storage_cleanup.owner_id = excluded.owner_id;

    -- 3) character-avatars: портреты персонажей именно этой книги (загруженные владельцем
    -- или соавтором); используемые другими книгами фиксируются с pending_delete = false.
    select pg_catalog.array_agg(c.id)
      into v_char_ids
      from public.characters c
     where c.book_id = old.id;

    if coalesce(pg_catalog.array_length(v_char_ids, 1), 0) > 0 then
      insert into private.book_storage_cleanup (book_id, owner_id, bucket_id, object_name, pending_delete)
      select old.id, old.user_id, 'character-avatars', o.name,
             not private.is_storage_object_referenced('character-avatars', o.name, old.id)
        from storage.objects o
       where o.bucket_id = 'character-avatars'
         and private.storage_path_character_id(o.name) = any(v_char_ids)
      on conflict (bucket_id, object_name) do update
        set book_id        = excluded.book_id,
            owner_id       = excluded.owner_id,
            pending_delete = excluded.pending_delete,
            created_at     = pg_catalog.now()
       where private.book_storage_cleanup.owner_id = excluded.owner_id;
    end if;

    -- 4) book-covers: обложка из папки владельца (pending_delete = false, если используется другой книгой).
    v_cover_path := private.storage_path_from_url(old.cover, 'book-covers');
    if v_cover_path is not null
       and (pg_catalog.string_to_array(v_cover_path, '/'))[1] = old.user_id::text
       and exists (
         select 1 from storage.objects o
          where o.bucket_id = 'book-covers' and o.name = v_cover_path
       )
    then
      insert into private.book_storage_cleanup (book_id, owner_id, bucket_id, object_name, pending_delete)
      values (
        old.id,
        old.user_id,
        'book-covers',
        v_cover_path,
        not private.is_storage_object_referenced('book-covers', v_cover_path, old.id)
      )
      on conflict (bucket_id, object_name) do update
        set book_id        = excluded.book_id,
            owner_id       = excluded.owner_id,
            pending_delete = excluded.pending_delete,
            created_at     = pg_catalog.now()
       where private.book_storage_cleanup.owner_id = excluded.owner_id;
    end if;
  exception when others then
    raise warning 'enqueue_book_storage_cleanup failed for book %: % (%)', old.id, sqlerrm, sqlstate;
  end;

  return old;
end;
$$;
