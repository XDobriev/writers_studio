-- Редактор чужой книги мог сменить строке book_id и унести главу (с версиями) в свою книгу:
-- политика update проверяет право и на старую, и на новую книгу, а обе ему доступны.
-- Строки между книгами приложение не переносит, поэтому триггер keep_user_id (стоит на всех
-- таблицах содержимого) теперь сохраняет и книгу. Имя оставлено, чтобы не пересоздавать триггеры.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/book_rows_stay_in_book.sql.
--
-- ROLLBACK: убрать строку new.book_id := old.book_id.

create or replace function private.keep_user_id()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.user_id := old.user_id;
  new.book_id := old.book_id;
  return new;
end;
$$;

-- Действует и на service_role: ручной перенос строки между книгами молча ничего не изменит.
comment on function private.keep_user_id() is 'update не меняет user_id и book_id строки';
