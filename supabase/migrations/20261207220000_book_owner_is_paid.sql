-- L-14, клиентская часть: внутри книги действует тариф её владельца (лимиты Free, хранение
-- копий), а профиль владельца соавтору читать нельзя. Функция отвечает участнику книги только
-- «платный или нет»; посторонний и несуществующая книга получают null.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/book_owner_is_paid.sql.
--
-- ROLLBACK: drop function public.book_owner_is_paid(uuid);  -- клиент вернётся к своему тарифу.

create or replace function public.book_owner_is_paid(p_book uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_paid(b.user_id)
    from public.books b
   where b.id = p_book and private.can_view_book(p_book)
$$;

revoke all on function public.book_owner_is_paid(uuid) from public, anon;
grant execute on function public.book_owner_is_paid(uuid) to authenticated;
