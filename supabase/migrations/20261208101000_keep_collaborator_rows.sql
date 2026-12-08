-- Строки, созданные соавтором, числятся за ним и удалялись каскадом вместе с его аккаунтом:
-- из книги владельца пропадали главы, заметки, сцены и версии. Перед удалением аккаунта его
-- строки в чужих книгах переходят владельцу книги. Свои книги удаляются, как раньше.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/collaborator_rows_survive.sql.
--
-- ROLLBACK: drop trigger hand_rows_to_book_owner on auth.users; drop function private.hand_rows_to_book_owner();
--           вернуть private.keep_user_id из 20261208001000_keep_row_book.sql.

-- Запрос клиента попадает сюда на глубине 1 и автора строки не меняет.
-- Глубже — только из другого триггера, то есть из передачи ниже.
create or replace function private.keep_user_id()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if pg_trigger_depth() = 1 then
    new.user_id := old.user_id;
  end if;
  new.book_id := old.book_id;
  return new;
end;
$$;

create function private.hand_rows_to_book_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  foreach t in array array[
    'chapters', 'characters', 'chapter_characters', 'character_relations', 'character_relationships',
    'character_relationship_events', 'timeline_events', 'locations', 'location_connections',
    'map_stamps', 'notes', 'draft_scenes'
  ] loop
    execute format('update public.%I r set user_id = b.user_id from public.books b
                     where b.id = r.book_id and r.user_id = $1 and b.user_id <> $1', t) using old.id;
  end loop;

  update public.chapter_versions v set user_id = b.user_id
    from public.chapters c
    join public.books b on b.id = c.book_id
   where c.id = v.chapter_id and v.user_id = old.id and b.user_id <> old.id;

  return old;
end;
$$;
revoke all on function private.hand_rows_to_book_owner() from public, anon, authenticated;

create trigger hand_rows_to_book_owner before delete on auth.users
  for each row execute function private.hand_rows_to_book_owner();
