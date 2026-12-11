-- T-35: полная очистка файлов книги в Storage при её удалении (включая файлы
-- текущих и ранее убранных соавторов) и защита от удаления чужих или всё ещё
-- используемых другими книгами файлов.
--
-- Проблема:
-- 1. Картинки глав (chapter-images) и портреты персонажей (character-avatars)
--    лежат в папке загрузившего (<user_id>/<book_id>/… и <user_id>/<char_id>.<ext>).
--    При удалении книги владелец не видел и не мог удалить файлы соавторов,
--    а убранный соавтор сохранял право удалить загруженные им файлы чужой книги.
-- 2. Файлы, на которые ссылаются другие книги (копии/продолжения серии),
--    не были защищены от удаления.
--
-- Решение:
-- 1. BEFORE DELETE ON public.books фиксирует в private.book_storage_cleanup все
--    файлы удаляемой книги (chapter-images, map-backgrounds, character-avatars,
--    book-covers), на которые не ссылается ни одна другая книга, с owner_id = OLD.user_id.
-- 2. Политики storage.objects для этих бакетов привязаны к праву на книгу (и к
--    очереди очистки для владельца удалённой книги), а DELETE дополнительно
--    запрещает удаление файлов, на которые ссылаются другие книги.
-- 3. RPC list_book_storage_cleanup / ack_book_storage_cleanup отдают владельцу
--    список файлов его удалённой книги для удаления через Storage API.
--
-- Не применять в проде без разрешения владельца.
-- Проверка: supabase/tests/book_storage_cleanup.sql и npm run db:replay.
--
-- ROLLBACK:
--   drop trigger if exists enqueue_book_storage_cleanup on public.books;
--   drop function if exists public.list_book_storage_cleanup(uuid, bigint);
--   drop function if exists public.ack_book_storage_cleanup(uuid, text, text[]);
--   drop policy if exists "storage_objects_immutable_key" on storage.objects;
--   вернуть политики storage.objects из 20261027000300_chapter_images_bucket.sql,
--   20261022000000_baseline_drift.sql, 20261023000000_map_backgrounds_delete_policy.sql,
--   202607271_storage_upsert_missing_select_policy.sql и 0012_character_avatar.sql;
--   drop index if exists public.chapters_with_chapter_images_idx,
--     public.draft_scenes_with_chapter_images_idx,
--     public.chapter_versions_with_chapter_images_idx,
--     public.books_map_bg_path_idx,
--     public.books_cover_path_idx,
--     public.characters_avatar_path_idx;
--   drop function if exists private.enqueue_book_storage_cleanup();
--   drop function if exists private.can_select_chapter_image(text),
--     private.can_insert_chapter_image(text), private.can_delete_chapter_image(text),
--     private.can_select_map_background(text), private.can_insert_map_background(text),
--     private.can_update_map_background(text), private.can_delete_map_background(text),
--     private.can_select_character_avatar(text), private.can_insert_character_avatar(text),
--     private.can_update_character_avatar(text), private.can_delete_character_avatar(text),
--     private.can_update_book_cover(text), private.can_delete_book_cover(text),
--     private.storage_object_name_unchanged(uuid, text, text),
--     private.is_storage_object_referenced(text, text, uuid),
--     private.html_references_chapter_image(text, text),
--     private.storage_path_book_id(text), private.storage_path_character_id(text),
--     private.storage_path_from_url(text, text), private.url_decode(text);
--   drop table if exists private.book_storage_cleanup;

create schema if not exists private;
grant usage on schema private to authenticated, service_role;

-- ============================================================
-- 1. Очередь очистки файлов удалённых книг (только в private)
-- ============================================================

-- Без FK на books и auth.users: книга удаляется в той же транзакции, а при
-- удалении аккаунта (delete from auth.users) строка в auth.users уже помечена
-- удалённой к моменту BEFORE DELETE на books.
create table if not exists private.book_storage_cleanup (
  id             bigint generated always as identity primary key,
  book_id        uuid not null,
  owner_id       uuid not null,
  bucket_id      text not null check (bucket_id in ('chapter-images', 'map-backgrounds', 'character-avatars', 'book-covers')),
  object_name    text not null,
  -- true: объект подлежит клиентской очистке; false: объект всё ещё используется
  -- другой книгой и запись фиксирует только owner_id для защиты от UUID-reuse.
  pending_delete boolean not null default true,
  created_at     timestamptz not null default now(),
  unique (bucket_id, object_name)
);

create index if not exists book_storage_cleanup_owner_book_idx
  on private.book_storage_cleanup (owner_id, book_id, id)
  where pending_delete;

revoke all on table private.book_storage_cleanup from public, anon, authenticated;

-- Частичные индексы для быстрой проверки ссылок из других книг без полного скана текстов.
create index if not exists chapters_with_chapter_images_idx
  on public.chapters (book_id)
  where content is not null and pg_catalog.strpos(content, '/chapter-images/') > 0;

create index if not exists draft_scenes_with_chapter_images_idx
  on public.draft_scenes (book_id)
  where content is not null and pg_catalog.strpos(content, '/chapter-images/') > 0;

create index if not exists chapter_versions_with_chapter_images_idx
  on public.chapter_versions (chapter_id)
  where content is not null and pg_catalog.strpos(content, '/chapter-images/') > 0;

-- ============================================================
-- 2. Разбор путей Storage и проверка ссылок из других книг
-- ============================================================

-- Безопасное декодирование %XX в UTF-8; при некорректной последовательности возвращает исходную строку.
create or replace function private.url_decode(p_input text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_len   int;
  v_pos   int := 1;
  v_pct   int;
  v_hex   text;
  v_bytes bytea := ''::bytea;
begin
  if p_input is null or pg_catalog.strpos(p_input, '%') = 0 or pg_catalog.char_length(p_input) > 4096 then
    return p_input;
  end if;

  v_len := pg_catalog.char_length(p_input);
  while v_pos <= v_len loop
    v_pct := pg_catalog.strpos(pg_catalog.substr(p_input, v_pos), '%');
    if v_pct = 0 then
      v_bytes := v_bytes || pg_catalog.convert_to(pg_catalog.substr(p_input, v_pos), 'UTF8');
      exit;
    end if;
    if v_pct > 1 then
      v_bytes := v_bytes || pg_catalog.convert_to(pg_catalog.substr(p_input, v_pos, v_pct - 1), 'UTF8');
    end if;
    v_pos := v_pos + v_pct - 1;
    v_hex := pg_catalog.substr(p_input, v_pos + 1, 2);
    if pg_catalog.char_length(v_hex) = 2 and v_hex ~ '^[0-9A-Fa-f]{2}$' then
      v_bytes := v_bytes || pg_catalog.decode(v_hex, 'hex');
      v_pos := v_pos + 3;
    else
      v_bytes := v_bytes || pg_catalog.convert_to('%', 'UTF8');
      v_pos := v_pos + 1;
    end if;
  end loop;

  return pg_catalog.convert_from(v_bytes, 'UTF8');
exception when others then
  return p_input;
end;
$$;

create or replace function private.storage_path_book_id(p_name text)
returns uuid
language sql immutable
set search_path = ''
as $$
  select case
    when p_name is not null
     and pg_catalog.array_length(s.parts, 1) >= 3
     and not ('' = any(s.parts))
     and not ('..' = any(s.parts))
     and not ('.' = any(s.parts))
     and s.parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then s.parts[2]::uuid
    else null
  end
  from (select pg_catalog.string_to_array(p_name, '/') as parts) s
$$;

create or replace function private.storage_path_character_id(p_name text)
returns uuid
language sql immutable
set search_path = ''
as $$
  select case
    when p_name is not null
     and pg_catalog.array_length(s.parts, 1) = 2
     and s.parts[1] <> ''
     and s.parts[1] not in ('.', '..')
     and pg_catalog.strpos(s.parts[2], '.') > 1
     and pg_catalog.split_part(s.parts[2], '.', 2) <> ''
     and pg_catalog.split_part(s.parts[2], '.', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then pg_catalog.split_part(s.parts[2], '.', 1)::uuid
    else null
  end
  from (select pg_catalog.string_to_array(p_name, '/') as parts) s
$$;

-- Используется в expression-индексах на public.books и public.characters:
-- SECURITY DEFINER + EXECUTE для authenticated/service_role позволяют Postgres
-- вычислять индекс при INSERT/UPDATE, не открывая private.url_decode напрямую.
create or replace function private.storage_path_from_url(p_url text, p_bucket text)
returns text
language sql
immutable
security definer
set search_path = ''
as $$
  select case
    when p_url is not null
     and p_bucket is not null
     and pg_catalog.strpos(p_url, '/' || p_bucket || '/') > 0
    then private.url_decode(
      nullif(
        pg_catalog.split_part(
          pg_catalog.split_part(
            pg_catalog.substr(
              p_url,
              pg_catalog.strpos(p_url, '/' || p_bucket || '/') + pg_catalog.char_length(p_bucket) + 2
            ),
            '?', 1
          ),
          '#', 1
        ),
        ''
      )
    )
    else null
  end
$$;

-- Частичные hash expression-индексы для O(1) проверки равенства по путям Storage
-- без B-tree ограничения в 2704 байта на длину URL.
create index if not exists books_map_bg_path_idx
  on public.books using hash (private.storage_path_from_url(map_bg_url, 'map-backgrounds'))
  where map_bg_url is not null and map_bg_url <> '';

create index if not exists books_cover_path_idx
  on public.books using hash (private.storage_path_from_url(cover, 'book-covers'))
  where cover is not null and cover <> '';

create index if not exists characters_avatar_path_idx
  on public.characters using hash (private.storage_path_from_url(avatar_url, 'character-avatars'))
  where avatar_url is not null and avatar_url <> '';

-- Точная проверка ссылки на конкретный объект chapter-images в HTML-тексте:
-- без ложных префиксных совпадений (1.webp vs 1.webp.bak) и с поддержкой %XX-кодирования.
create or replace function private.html_references_chapter_image(
  p_content text,
  p_name text
) returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_prefix       text;
  v_name_chars   int;
  v_max_cand_len int;
  v_cand_chars   int;
  v_m            text[];
  v_cand         text;
begin
  if p_content is null or p_name is null or p_name = '' then
    return false;
  end if;
  if pg_catalog.strpos(p_content, '/chapter-images/') = 0 then
    return false;
  end if;

  -- Быстрый отсев по ASCII-префиксу <user_id>/<book_id>/ (UUID в URL не percent-кодируются).
  v_prefix := pg_catalog.split_part(p_name, '/', 1) || '/' || pg_catalog.split_part(p_name, '/', 2) || '/';
  if v_prefix ~ '^[0-9A-Za-z_-]+/[0-9A-Za-z_-]+/$'
     and pg_catalog.strpos(p_content, v_prefix) = 0 then
    return false;
  end if;

  v_name_chars := pg_catalog.char_length(p_name);
  v_max_cand_len := pg_catalog.octet_length(p_name) * 3;

  for v_m in
    select pg_catalog.regexp_matches(p_content, '/chapter-images/([^"''<>?#&\s]+)', 'g')
  loop
    v_cand := v_m[1];
    if v_cand = p_name then
      return true;
    end if;
    if pg_catalog.strpos(v_cand, '%') > 0 then
      v_cand_chars := pg_catalog.char_length(v_cand);
      if v_cand_chars >= v_name_chars
         and v_cand_chars <= v_max_cand_len
         and private.url_decode(v_cand) = p_name then
        return true;
      end if;
    end if;
  end loop;

  if pg_catalog.strpos(p_name, ' ') > 0 then
    for v_m in
      select pg_catalog.regexp_matches(p_content, '/chapter-images/([^"''<>?#&\n\r\t]+)', 'g')
    loop
      v_cand := pg_catalog.btrim(v_m[1]);
      if v_cand = p_name then
        return true;
      end if;
      if pg_catalog.strpos(v_cand, '%') > 0 then
        v_cand_chars := pg_catalog.char_length(v_cand);
        if v_cand_chars >= v_name_chars
           and v_cand_chars <= v_max_cand_len
           and private.url_decode(v_cand) = p_name then
          return true;
        end if;
      end if;
    end loop;
  end if;

  return false;
end;
$$;

-- Проверяет, ссылается ли хоть одна книга (кроме p_exclude_book) на объект Storage.
-- Закрыта для authenticated: вызывается только из SECURITY DEFINER функций в private/public.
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

revoke all on function
  private.url_decode(text),
  private.storage_path_book_id(text),
  private.storage_path_character_id(text),
  private.html_references_chapter_image(text, text),
  private.is_storage_object_referenced(text, text, uuid)
from public, anon, authenticated;

revoke all on function private.storage_path_from_url(text, text) from public, anon;
grant execute on function private.storage_path_from_url(text, text) to authenticated, service_role;

-- ============================================================
-- 3. Триггер постановки файлов в очередь при удалении книги
-- ============================================================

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

revoke all on function private.enqueue_book_storage_cleanup() from public, anon, authenticated;

drop trigger if exists enqueue_book_storage_cleanup on public.books;
create trigger enqueue_book_storage_cleanup
  before delete on public.books
  for each row execute function private.enqueue_book_storage_cleanup();

-- ============================================================
-- 4. Функции проверки прав для RLS-политик storage.objects
-- ============================================================

-- chapter-images
create or replace function private.can_select_chapter_image(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_book uuid := private.storage_path_book_id(p_name);
begin
  if v_uid is null then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'chapter-images'
       and q.object_name = p_name
       and q.owner_id = v_uid
  ) then
    return true;
  end if;
  if v_book is null then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'chapter-images'
       and q.object_name = p_name
       and q.owner_id <> v_uid
  ) then
    return false;
  end if;
  if exists (select 1 from public.books b where b.id = v_book and b.user_id = v_uid) then
    return true;
  end if;
  return (pg_catalog.string_to_array(p_name, '/'))[1] = v_uid::text
     and private.can_edit_book(v_book);
end;
$$;

create or replace function private.can_insert_chapter_image(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_book uuid := private.storage_path_book_id(p_name);
begin
  if v_uid is null or v_book is null then
    return false;
  end if;
  if (pg_catalog.string_to_array(p_name, '/'))[1] <> v_uid::text then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'chapter-images'
       and q.object_name = p_name
       and q.owner_id <> v_uid
  ) then
    return false;
  end if;
  return private.can_edit_book(v_book);
end;
$$;

create or replace function private.can_delete_chapter_image(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_book uuid := private.storage_path_book_id(p_name);
begin
  if v_uid is null then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'chapter-images'
       and q.object_name = p_name
       and q.owner_id = v_uid
  ) then
    return not private.is_storage_object_referenced('chapter-images', p_name, null);
  end if;
  if v_book is null then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'chapter-images'
       and q.object_name = p_name
       and q.owner_id <> v_uid
  ) then
    return false;
  end if;
  if exists (
    select 1 from public.books b where b.id = v_book and b.user_id = v_uid
  ) then
    return not private.is_storage_object_referenced('chapter-images', p_name, v_book);
  end if;
  return false;
end;
$$;

-- map-backgrounds
create or replace function private.can_select_map_background(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_book  uuid := private.storage_path_book_id(p_name);
  v_first text;
begin
  if v_uid is null or p_name is null then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'map-backgrounds'
       and q.object_name = p_name
       and q.owner_id = v_uid
  ) then
    return true;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'map-backgrounds'
       and q.object_name = p_name
       and q.owner_id <> v_uid
  ) then
    return false;
  end if;
  v_first := (pg_catalog.string_to_array(p_name, '/'))[1];
  if v_first <> v_uid::text then
    return false;
  end if;
  if v_book is not null and exists (
    select 1 from public.books b where b.id = v_book and b.user_id = v_uid
  ) then
    return true;
  end if;
  -- Продолжение, унаследовавшее фон уже удалённой книги-источника, должно иметь
  -- право прочитать исходный файл при копировании в следующую книгу серии.
  return exists (
    select 1 from public.books b
     where b.user_id = v_uid
       and b.map_bg_url is not null
       and b.map_bg_url <> ''
       and private.storage_path_from_url(b.map_bg_url, 'map-backgrounds') = p_name
  );
end;
$$;

create or replace function private.can_insert_map_background(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_book uuid := private.storage_path_book_id(p_name);
begin
  if v_uid is null or v_book is null then
    return false;
  end if;
  if (pg_catalog.string_to_array(p_name, '/'))[1] <> v_uid::text then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'map-backgrounds'
       and q.object_name = p_name
       and q.owner_id <> v_uid
  ) then
    return false;
  end if;
  return exists (select 1 from public.books b where b.id = v_book and b.user_id = v_uid);
end;
$$;

create or replace function private.can_update_map_background(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_book uuid := private.storage_path_book_id(p_name);
begin
  if v_uid is null or v_book is null then
    return false;
  end if;
  if (pg_catalog.string_to_array(p_name, '/'))[1] <> v_uid::text then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'map-backgrounds'
       and q.object_name = p_name
       and q.owner_id <> v_uid
  ) then
    return false;
  end if;
  if not exists (select 1 from public.books b where b.id = v_book and b.user_id = v_uid) then
    return false;
  end if;
  return not private.is_storage_object_referenced('map-backgrounds', p_name, v_book);
end;
$$;

create or replace function private.can_delete_map_background(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_book uuid := private.storage_path_book_id(p_name);
begin
  if v_uid is null or p_name is null then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'map-backgrounds'
       and q.object_name = p_name
       and q.owner_id = v_uid
  ) then
    return not private.is_storage_object_referenced('map-backgrounds', p_name, null);
  end if;
  if v_book is null then
    return false;
  end if;
  if (pg_catalog.string_to_array(p_name, '/'))[1] <> v_uid::text then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'map-backgrounds'
       and q.object_name = p_name
       and q.owner_id <> v_uid
  ) then
    return false;
  end if;
  if exists (
    select 1 from public.books b where b.id = v_book and b.user_id = v_uid
  ) then
    return not private.is_storage_object_referenced('map-backgrounds', p_name, v_book);
  end if;
  return false;
end;
$$;

-- character-avatars
create or replace function private.can_select_character_avatar(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_char uuid := private.storage_path_character_id(p_name);
  v_book uuid;
  v_own  uuid;
begin
  if v_uid is null then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'character-avatars'
       and q.object_name = p_name
       and q.owner_id = v_uid
  ) then
    return true;
  end if;
  if v_char is null then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'character-avatars'
       and q.object_name = p_name
       and q.owner_id <> v_uid
  ) then
    return false;
  end if;
  select c.book_id, b.user_id
    into v_book, v_own
    from public.characters c
    join public.books b on b.id = c.book_id
   where c.id = v_char;
  if found then
    if v_own = v_uid then
      return true;
    end if;
    return pg_catalog.split_part(p_name, '/', 1) = v_uid::text
       and private.can_edit_book(v_book);
  end if;
  -- Продолжение, унаследовавшее портрет героя из уже удалённой книги-источника,
  -- должно позволять владельцу скопировать его в следующее продолжение.
  return exists (
    select 1
      from public.characters c
      join public.books b on b.id = c.book_id
     where b.user_id = v_uid
       and c.avatar_url is not null
       and c.avatar_url <> ''
       and private.storage_path_from_url(c.avatar_url, 'character-avatars') = p_name
  );
end;
$$;

create or replace function private.can_insert_character_avatar(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_char uuid := private.storage_path_character_id(p_name);
begin
  if v_uid is null or v_char is null then
    return false;
  end if;
  if pg_catalog.split_part(p_name, '/', 1) <> v_uid::text then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'character-avatars'
       and q.object_name = p_name
       and q.owner_id <> v_uid
  ) then
    return false;
  end if;
  return exists (
    select 1 from public.characters c
     where c.id = v_char and private.can_edit_book(c.book_id)
  );
end;
$$;

create or replace function private.can_update_character_avatar(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_char uuid := private.storage_path_character_id(p_name);
  v_book uuid;
begin
  if v_uid is null or v_char is null then
    return false;
  end if;
  if pg_catalog.split_part(p_name, '/', 1) <> v_uid::text then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'character-avatars'
       and q.object_name = p_name
       and q.owner_id <> v_uid
  ) then
    return false;
  end if;
  select c.book_id into v_book
    from public.characters c
   where c.id = v_char
     and private.can_edit_book(c.book_id);
  if not found then
    return false;
  end if;
  return not private.is_storage_object_referenced('character-avatars', p_name, v_book);
end;
$$;

create or replace function private.can_delete_character_avatar(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_char uuid := private.storage_path_character_id(p_name);
  v_book uuid;
begin
  if v_uid is null then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'character-avatars'
       and q.object_name = p_name
       and q.owner_id = v_uid
  ) then
    return not private.is_storage_object_referenced('character-avatars', p_name, null);
  end if;
  if v_char is null then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'character-avatars'
       and q.object_name = p_name
       and q.owner_id <> v_uid
  ) then
    return false;
  end if;
  select c.book_id into v_book
    from public.characters c
    join public.books b on b.id = c.book_id
   where c.id = v_char and b.user_id = v_uid;
  if found then
    return not private.is_storage_object_referenced('character-avatars', p_name, v_book);
  end if;
  return false;
end;
$$;

-- book-covers
create or replace function private.can_update_book_cover(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_parts text[];
begin
  if v_uid is null or p_name is null then
    return false;
  end if;
  v_parts := pg_catalog.string_to_array(p_name, '/');
  if pg_catalog.array_length(v_parts, 1) < 2
     or '' = any(v_parts)
     or '..' = any(v_parts)
     or '.' = any(v_parts)
     or v_parts[1] <> v_uid::text then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'book-covers'
       and q.object_name = p_name
       and q.owner_id <> v_uid
  ) then
    return false;
  end if;
  return not private.is_storage_object_referenced('book-covers', p_name, null);
end;
$$;

create or replace function private.can_delete_book_cover(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_parts text[];
begin
  if v_uid is null or p_name is null then
    return false;
  end if;
  v_parts := pg_catalog.string_to_array(p_name, '/');
  if pg_catalog.array_length(v_parts, 1) < 2
     or '' = any(v_parts)
     or '..' = any(v_parts)
     or '.' = any(v_parts)
     or v_parts[1] <> v_uid::text then
    return false;
  end if;
  if exists (
    select 1 from private.book_storage_cleanup q
     where q.bucket_id = 'book-covers'
       and q.object_name = p_name
       and q.owner_id <> v_uid
  ) then
    return false;
  end if;
  return not private.is_storage_object_referenced('book-covers', p_name, null);
end;
$$;

-- Запрет переименования/переноса объекта (storage.move() = UPDATE name) в WITH CHECK:
-- STABLE-функция читает снимок до начала UPDATE, поэтому in-place upsert проходит,
-- а смена name или bucket_id отклоняется RLS (42501).
create or replace function private.storage_object_name_unchanged(
  p_id uuid,
  p_bucket text,
  p_name text
) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and p_id is not null
     and p_bucket is not null
     and p_name is not null
     and exists (
       select 1 from storage.objects o
        where o.id = p_id
          and o.bucket_id = p_bucket
          and o.name = p_name
     )
$$;

revoke all on function
  private.can_select_chapter_image(text),
  private.can_insert_chapter_image(text),
  private.can_delete_chapter_image(text),
  private.can_select_map_background(text),
  private.can_insert_map_background(text),
  private.can_update_map_background(text),
  private.can_delete_map_background(text),
  private.can_select_character_avatar(text),
  private.can_insert_character_avatar(text),
  private.can_update_character_avatar(text),
  private.can_delete_character_avatar(text),
  private.can_update_book_cover(text),
  private.can_delete_book_cover(text),
  private.storage_object_name_unchanged(uuid, text, text)
from public, anon;

grant execute on function
  private.can_select_chapter_image(text),
  private.can_insert_chapter_image(text),
  private.can_delete_chapter_image(text),
  private.can_select_map_background(text),
  private.can_insert_map_background(text),
  private.can_update_map_background(text),
  private.can_delete_map_background(text),
  private.can_select_character_avatar(text),
  private.can_insert_character_avatar(text),
  private.can_update_character_avatar(text),
  private.can_delete_character_avatar(text),
  private.can_update_book_cover(text),
  private.can_delete_book_cover(text),
  private.storage_object_name_unchanged(uuid, text, text)
to authenticated;

-- ============================================================
-- 5. Политики storage.objects
-- ============================================================

-- chapter-images
drop policy if exists "chapter_images_select" on storage.objects;
create policy "chapter_images_select"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'chapter-images'
    and private.can_select_chapter_image(name)
  );

drop policy if exists "chapter_images_insert" on storage.objects;
create policy "chapter_images_insert"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'chapter-images'
    and private.can_insert_chapter_image(name)
  );

drop policy if exists "chapter_images_delete" on storage.objects;
create policy "chapter_images_delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'chapter-images'
    and private.can_delete_chapter_image(name)
  );

-- map-backgrounds
drop policy if exists "Users read own map bg" on storage.objects;
create policy "Users read own map bg"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'map-backgrounds'
    and private.can_select_map_background(name)
  );

drop policy if exists "Users upload own map bg" on storage.objects;
create policy "Users upload own map bg"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'map-backgrounds'
    and private.can_insert_map_background(name)
  );

drop policy if exists "Users update own map bg" on storage.objects;
create policy "Users update own map bg"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'map-backgrounds'
    and private.can_update_map_background(name)
  )
  with check (
    bucket_id = 'map-backgrounds'
    and private.can_insert_map_background(name)
  );

drop policy if exists "Users delete own map bg" on storage.objects;
create policy "Users delete own map bg"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'map-backgrounds'
    and private.can_delete_map_background(name)
  );

-- character-avatars
drop policy if exists "character_avatars_select" on storage.objects;
create policy "character_avatars_select"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'character-avatars'
    and private.can_select_character_avatar(name)
  );

drop policy if exists "character_avatars_insert" on storage.objects;
create policy "character_avatars_insert"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'character-avatars'
    and private.can_insert_character_avatar(name)
  );

drop policy if exists "character_avatars_update" on storage.objects;
create policy "character_avatars_update"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'character-avatars'
    and private.can_update_character_avatar(name)
  )
  with check (
    bucket_id = 'character-avatars'
    and private.can_insert_character_avatar(name)
  );

drop policy if exists "character_avatars_delete" on storage.objects;
create policy "character_avatars_delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'character-avatars'
    and private.can_delete_character_avatar(name)
  );

-- book-covers (insert/select без изменений: обложка грузится до создания книги;
-- update/delete запрещают подмену, перенос и удаление используемых обложек)
drop policy if exists "Users update own covers" on storage.objects;
create policy "Users update own covers"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'book-covers'
    and private.can_update_book_cover(name)
  )
  with check (
    bucket_id = 'book-covers'
    and private.can_update_book_cover(name)
  );

drop policy if exists "Users delete own covers" on storage.objects;
create policy "Users delete own covers"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'book-covers'
    and private.can_delete_book_cover(name)
  );

-- Общий RESTRICTIVE-запрет на смену (id, bucket_id, name) при любом UPDATE от authenticated:
-- закрывает кросс-бакетный перенос (в том числе через avatars_owner_update), storage.move()
-- и подмену id, сохраняя in-place upsert во всех бакетах (включая avatars).
drop policy if exists "storage_objects_immutable_key" on storage.objects;
create policy "storage_objects_immutable_key"
  on storage.objects as restrictive for update to authenticated
  using (true)
  with check (private.storage_object_name_unchanged(id, bucket_id, name));

-- ============================================================
-- 6. RPC для клиентской очистки после удаления книги
-- ============================================================

create or replace function public.list_book_storage_cleanup(
  p_book uuid,
  p_after_id bigint default 0
)
returns table (id bigint, bucket_id text, object_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid               uuid := (select auth.uid());
  v_after             bigint := coalesce(p_after_id, 0);
  v_book_seg          text;
  v_has_upper_book_id boolean := false;
  v_has_ext_ch_refs   boolean := false;
begin
  if v_uid is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if p_book is null then
    return;
  end if;

  if exists (
    select 1 from private.book_storage_cleanup q
     where q.owner_id = v_uid
       and q.book_id = p_book
       and q.pending_delete
       and q.bucket_id = 'chapter-images'
       and q.id > v_after
  ) then
    v_book_seg := '/' || p_book::text || '/';
    v_has_upper_book_id := exists (
      select 1 from private.book_storage_cleanup q
       where q.owner_id = v_uid
         and q.book_id = p_book
         and q.pending_delete
         and q.bucket_id = 'chapter-images'
         and q.id > v_after
         and pg_catalog.split_part(q.object_name, '/', 2) <> p_book::text
    );
    if v_has_upper_book_id then
      v_has_ext_ch_refs :=
        exists (
          select 1 from public.chapters c
           where c.content is not null
             and pg_catalog.strpos(c.content, '/chapter-images/') > 0
             and pg_catalog.strpos(pg_catalog.lower(c.content), v_book_seg) > 0
        )
        or exists (
          select 1 from public.draft_scenes d
           where d.content is not null
             and pg_catalog.strpos(d.content, '/chapter-images/') > 0
             and pg_catalog.strpos(pg_catalog.lower(d.content), v_book_seg) > 0
        )
        or exists (
          select 1 from public.chapter_versions v
           where v.content is not null
             and pg_catalog.strpos(v.content, '/chapter-images/') > 0
             and pg_catalog.strpos(pg_catalog.lower(v.content), v_book_seg) > 0
        );
    else
      v_has_ext_ch_refs :=
        exists (
          select 1 from public.chapters c
           where c.content is not null
             and pg_catalog.strpos(c.content, '/chapter-images/') > 0
             and pg_catalog.strpos(c.content, v_book_seg) > 0
        )
        or exists (
          select 1 from public.draft_scenes d
           where d.content is not null
             and pg_catalog.strpos(d.content, '/chapter-images/') > 0
             and pg_catalog.strpos(d.content, v_book_seg) > 0
        )
        or exists (
          select 1 from public.chapter_versions v
           where v.content is not null
             and pg_catalog.strpos(v.content, '/chapter-images/') > 0
             and pg_catalog.strpos(v.content, v_book_seg) > 0
        );
    end if;
  end if;

  return query
    select q.id, q.bucket_id, q.object_name
      from private.book_storage_cleanup q
     where q.owner_id = v_uid
       and q.book_id = p_book
       and q.pending_delete
       and q.id > v_after
       and exists (
         select 1 from storage.objects o
          where o.bucket_id = q.bucket_id and o.name = q.object_name
       )
       and (
         (q.bucket_id = 'chapter-images' and not v_has_ext_ch_refs)
         or not private.is_storage_object_referenced(q.bucket_id, q.object_name, null)
       )
     order by q.id
     limit 500;
end;
$$;

create or replace function public.ack_book_storage_cleanup(
  p_book uuid,
  p_bucket text,
  p_names text[]
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  delete from private.book_storage_cleanup q
   where q.owner_id = v_uid
     and q.book_id = p_book
     and q.bucket_id = p_bucket
     and q.object_name = any(coalesce(p_names, array[]::text[]))
     and not exists (
       select 1 from storage.objects o
        where o.bucket_id = q.bucket_id and o.name = q.object_name
     );
end;
$$;

revoke all on function
  public.list_book_storage_cleanup(uuid, bigint),
  public.ack_book_storage_cleanup(uuid, text, text[])
from public, anon;

grant execute on function
  public.list_book_storage_cleanup(uuid, bigint),
  public.ack_book_storage_cleanup(uuid, text, text[])
to authenticated;
