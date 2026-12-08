-- Политики содержимого проверяют только book_id строки. Ограничивающие политики требуют,
-- чтобы и родители строки (глава, герой, локация) были из той же книги.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/book_rows_stay_in_book.sql.
-- Строки, которые уже нарушают правило, политики не трогают, но изменить их автор не сможет:
-- перед применением в проде найти их чтением (join с родителем по id и book_id <> book_id).
--
-- ROLLBACK: drop policy для пяти политик ниже.
begin;

create policy "chapter link parents in book" on public.chapter_characters
  as restrictive for all to authenticated using (true)
  with check (
    exists (select 1 from public.chapters c
             where c.id = chapter_characters.chapter_id and c.book_id = chapter_characters.book_id)
    and exists (select 1 from public.characters p
             where p.id = chapter_characters.character_id and p.book_id = chapter_characters.book_id));

create policy "relation characters in book" on public.character_relations
  as restrictive for all to authenticated using (true)
  with check (
    exists (select 1 from public.characters p
             where p.id = character_relations.from_character_id and p.book_id = character_relations.book_id)
    and exists (select 1 from public.characters p
             where p.id = character_relations.to_character_id and p.book_id = character_relations.book_id));

create policy "connection locations in book" on public.location_connections
  as restrictive for all to authenticated using (true)
  with check (
    exists (select 1 from public.locations l
             where l.id = location_connections.from_id and l.book_id = location_connections.book_id)
    and exists (select 1 from public.locations l
             where l.id = location_connections.to_id and l.book_id = location_connections.book_id));

create policy "note chapter in book" on public.notes
  as restrictive for all to authenticated using (true)
  with check (
    chapter_id is null or exists (select 1 from public.chapters c
             where c.id = notes.chapter_id and c.book_id = notes.book_id));

create policy "event chapter in book" on public.timeline_events
  as restrictive for all to authenticated using (true)
  with check (
    chapter_id is null or exists (select 1 from public.chapters c
             where c.id = timeline_events.chapter_id and c.book_id = timeline_events.book_id));

commit;
