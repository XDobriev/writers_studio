-- Политики содержимого проверяют только book_id строки. Ограничивающие политики не дают
-- сослаться на родителя (главу, героя, локацию) из другой книги.
--
-- Запрещается именно «родитель есть, но в другой книге», а не «родителя не видно»: отсутствующий
-- родитель должен дойти до внешнего ключа (23503), по этой ошибке офлайн-очередь отвязывает
-- удалённую главу и отправляет заметку заново. RLS проверяется раньше ключа и дала бы 42501.
-- Функции security definer: чужую главу автор не видит, но отличить её от удалённой нужно.
--
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/book_rows_stay_in_book.sql.
-- Строки, которые уже нарушают правило, политики не трогают, но изменить их автор не сможет:
-- перед применением в проде найти их чтением (join с родителем по id и book_id <> book_id).
--
-- ROLLBACK: drop policy для пяти политик ниже, drop function для трёх функций.
begin;

create function private.chapter_elsewhere(p_id uuid, p_book uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.chapters where id = p_id and book_id <> p_book) $$;

create function private.character_elsewhere(p_id uuid, p_book uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.characters where id = p_id and book_id <> p_book) $$;

create function private.location_elsewhere(p_id uuid, p_book uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.locations where id = p_id and book_id <> p_book) $$;

revoke all on function private.chapter_elsewhere(uuid, uuid), private.character_elsewhere(uuid, uuid),
  private.location_elsewhere(uuid, uuid) from public;
grant execute on function private.chapter_elsewhere(uuid, uuid), private.character_elsewhere(uuid, uuid),
  private.location_elsewhere(uuid, uuid) to authenticated;

create policy "chapter link parents in book" on public.chapter_characters
  as restrictive for all to authenticated using (true)
  with check (not private.chapter_elsewhere(chapter_id, book_id)
    and not private.character_elsewhere(character_id, book_id));

create policy "relation characters in book" on public.character_relations
  as restrictive for all to authenticated using (true)
  with check (not private.character_elsewhere(from_character_id, book_id)
    and not private.character_elsewhere(to_character_id, book_id));

create policy "connection locations in book" on public.location_connections
  as restrictive for all to authenticated using (true)
  with check (not private.location_elsewhere(from_id, book_id)
    and not private.location_elsewhere(to_id, book_id));

create policy "note chapter in book" on public.notes
  as restrictive for all to authenticated using (true)
  with check (not private.chapter_elsewhere(chapter_id, book_id));

create policy "event chapter in book" on public.timeline_events
  as restrictive for all to authenticated using (true)
  with check (not private.chapter_elsewhere(chapter_id, book_id));

commit;
