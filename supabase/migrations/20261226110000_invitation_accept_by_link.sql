-- D-28: приглашение соавтора принимает тот, у кого ссылка, без сверки адреса.
-- Раньше почта аккаунта должна была совпасть с адресом из приглашения, а у вошедших через
-- Telegram и VK она служебная (tg-…@telegram.local): принять письмо они не могли никогда.
-- Ссылка одноразовая, действует 7 дней и приходит в почтовый ящик; приглашение без письма
-- так работало с самого начала. Кто принял, владелец видит в списке соавторов и может убрать.
-- Права на функцию create or replace не меняет.
--
-- ROLLBACK: вернуть accept_book_invitation из 20261206190000_book_collaborators.sql.

create or replace function public.accept_book_invitation(p_token text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_inv   public.book_invitations%rowtype;
begin
  if v_uid is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  select * into v_inv
    from public.book_invitations
   where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex')
   for update;

  -- Одинаковый ответ для несуществующего, просроченного и принятого токена.
  if not found or v_inv.accepted_at is not null or v_inv.expires_at <= now() then
    raise exception 'invalid_invitation' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.books where id = v_inv.book_id and user_id = v_uid) then
    raise exception 'invalid_invitation' using errcode = 'P0002';
  end if;

  insert into public.book_collaborators (book_id, user_id, role, invited_by)
  values (v_inv.book_id, v_uid, v_inv.role, v_inv.invited_by)
  on conflict (book_id, user_id) do update set role = excluded.role;

  update public.book_invitations
     set accepted_at = now(), accepted_by = v_uid
   where id = v_inv.id;

  return v_inv.book_id;
end;
$$;
