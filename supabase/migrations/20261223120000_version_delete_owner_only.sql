-- Копии глав — страховка от переписанного текста: тот, кто переписал, не должен иметь возможность
-- убрать или обесценить прежний вариант. Читать и создавать версии соавторы могут как раньше,
-- хранение по тарифу (prune_chapter_versions) не меняется.
--   1. Удаляет версии только владелец книги.
--   2. Клиент не задаёт дату копии: копии «из будущего» вытесняли бы настоящие. Свой id задавать
--      можно (по нему повтор отправки отличает уже записанную копию).
--   3. id главы, лежащей в корзине, нельзя занять в другой книге: иначе восстановление отказывает,
--      и через 30 дней глава пропадает вместе с копиями. Занятый id копии не мешает
--      восстановлению: возвращаемая копия получает новый.
-- Не применять в проде без разрешения владельца.
-- Проверки: supabase/tests/version_delete_owner.sql, version_copies_protection.sql.
--
-- ROLLBACK: drop policy "chapter_versions delete owner" on public.chapter_versions;
--           create policy "chapter_versions delete editor" on public.chapter_versions
--             for delete to authenticated using (private.can_edit_chapter(chapter_id));
--           revoke insert (id, chapter_id, user_id, content, word_count, label, trigger)
--             on public.chapter_versions from authenticated;
--           grant insert on public.chapter_versions to authenticated;
--           drop trigger keep_trashed_chapter_id on public.chapters;
--           drop function private.keep_trashed_chapter_id();
--           drop index public.deleted_chapters_chapter_idx;
--           drop trigger chapter_versions_free_restored_id on public.chapter_versions;
--           drop function private.free_restored_version_id();

drop policy if exists "chapter_versions delete editor" on public.chapter_versions;
drop policy if exists "chapter_versions delete owner" on public.chapter_versions;
create policy "chapter_versions delete owner" on public.chapter_versions
  for delete to authenticated using (
    exists (
      select 1 from public.chapters c
        join public.books b on b.id = c.book_id
       where c.id = chapter_versions.chapter_id
         and b.user_id = (select auth.uid())
    )
  );

revoke insert on public.chapter_versions from authenticated;
grant insert (id, chapter_id, user_id, content, word_count, label, trigger)
  on public.chapter_versions to authenticated;

create index if not exists deleted_chapters_chapter_idx on public.deleted_chapters (chapter_id);

-- Восстановление вставляет главу с прежним id в ту же книгу — это не запрещено.
create or replace function private.keep_trashed_chapter_id()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  -- При UPDATE книгу строки не сменить: keep_user_id вернёт прежнюю, но сработает позже этого
  -- триггера (порядок по имени), поэтому new.book_id здесь ещё может быть подменён.
  v_book uuid := case when tg_op = 'UPDATE' then old.book_id else new.book_id end;
begin
  if exists (
    select 1 from public.deleted_chapters d
     where d.chapter_id = new.id and d.book_id <> v_book
  ) then
    raise exception 'chapter_id_in_trash' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function private.keep_trashed_chapter_id() from public, anon, authenticated;

drop trigger if exists keep_trashed_chapter_id on public.chapters;
create trigger keep_trashed_chapter_id
  before insert or update of id on public.chapters
  for each row execute function private.keep_trashed_chapter_id();

-- Только вставки не от клиента (restore_deleted_chapter — security definer): клиентский повтор
-- с тем же id должен по-прежнему получать 23505. Функция намеренно security invoker.
create or replace function private.free_restored_version_id()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user <> 'authenticated'
     and exists (select 1 from public.chapter_versions v where v.id = new.id) then
    new.id := gen_random_uuid();
  end if;
  return new;
end;
$$;

revoke all on function private.free_restored_version_id() from public, anon, authenticated;

drop trigger if exists chapter_versions_free_restored_id on public.chapter_versions;
create trigger chapter_versions_free_restored_id
  before insert on public.chapter_versions
  for each row execute function private.free_restored_version_id();
