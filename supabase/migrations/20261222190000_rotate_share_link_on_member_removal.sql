-- Владелец убрал соавтора: ссылка для чтения заменяется, прежняя перестаёт открываться.
-- Непринятые приглашения на его адрес отзываются: по ним он вернулся бы и увидел новую ссылку.
-- Выход соавтора по своей воле ссылку не меняет. Книга без ссылки остаётся без неё.
-- Права функции сохраняются: CREATE OR REPLACE.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/share_link_rotation.sql.
--
-- ROLLBACK: заново выполнить remove_book_collaborator из 20261206190000_book_collaborators.sql.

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
  if found and p_user is distinct from v_uid then
    delete from public.book_invitations
     where book_id = p_book and accepted_at is null
       and email = (select lower(u.email) from auth.users u where u.id = p_user);
    update public.books set share_token = gen_random_uuid()
     where id = p_book and share_token is not null;
  end if;
end;
$$;
