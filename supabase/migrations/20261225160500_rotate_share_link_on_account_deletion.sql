-- Соавтор видел ссылку для чтения. Она менялась, когда его убирали или он выходил сам
-- (remove_book_collaborator), но не когда он удалял аккаунт: строка соавтора уходит каскадом.
-- Теперь ссылку меняет триггер на удаление строки, любым путём; из функции замена убрана.
-- Книга без ссылки её не получает. Удаление самой книги ничего не меняет: обновлять уже нечего.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/share_link_rotation.sql.
--
-- ROLLBACK: drop trigger rotate_share_link on public.book_collaborators;
--           drop function private.rotate_share_link();
--           вернуть remove_book_collaborator из 20261222190000_rotate_share_link_on_member_removal.sql

create or replace function private.rotate_share_link()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.books set share_token = gen_random_uuid()
   where id = old.book_id and share_token is not null;
  return null;
end;
$$;
revoke all on function private.rotate_share_link() from public, anon, authenticated;

drop trigger if exists rotate_share_link on public.book_collaborators;
create trigger rotate_share_link
  after delete on public.book_collaborators
  for each row execute function private.rotate_share_link();

create or replace function public.remove_book_collaborator(p_book uuid, p_user uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if p_user is distinct from v_uid
     and not exists (select 1 from public.books where id = p_book and user_id = v_uid) then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  delete from public.book_collaborators where book_id = p_book and user_id = p_user;
  if found then
    delete from public.book_invitations
     where book_id = p_book and accepted_at is null
       and email = (select lower(u.email) from auth.users u where u.id = p_user);
  end if;
end;
$$;
