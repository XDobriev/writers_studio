-- Лимит 20 приглашений в сутки считался по book_invitations, а строки оттуда удаляют повторное
-- приглашение на тот же адрес, отзыв и удаление книги: письма можно было слать без ограничения.
-- Теперь отправки считаются по отдельному журналу (только кто и когда, без адресов).
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/book_invitations_rate_limit.sql.
--
-- ROLLBACK: вернуть create_book_invitation из 20261206190000_book_collaborators.sql;
--           drop table private.invitation_sends;

create table private.invitation_sends (
  user_id    uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index invitation_sends_user_idx on private.invitation_sends (user_id, created_at);
alter table private.invitation_sends enable row level security;
revoke all on private.invitation_sends from public, anon, authenticated;

-- Уже отправленные за последние сутки тоже в счёт.
insert into private.invitation_sends (user_id, created_at)
select invited_by, created_at from public.book_invitations
 where created_at > now() - interval '1 day';

create or replace function public.create_book_invitation(
  p_book uuid, p_email text, p_role text
) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_token text;
begin
  if v_uid is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if not exists (select 1 from public.books where id = p_book and user_id = v_uid) then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if p_role not in ('editor', 'viewer') then
    raise exception 'invalid role' using errcode = '22023';
  end if;
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'invalid email' using errcode = '22023';
  end if;

  -- Лимиты: не более 20 приглашений в сутки и 3 соавторов+ожидающих на книгу.
  -- Замок: параллельные запросы не должны видеть один и тот же счётчик.
  perform pg_advisory_xact_lock(hashtext('invite:' || v_uid::text));
  delete from private.invitation_sends
   where user_id = v_uid and created_at <= now() - interval '1 day';
  if (select count(*) from private.invitation_sends where user_id = v_uid) >= 20 then
    raise exception 'rate_limit' using errcode = 'P0001';
  end if;

  if v_email is not null then
    delete from public.book_invitations
     where book_id = p_book and email = v_email and accepted_at is null;
  end if;

  if (select count(*) from public.book_collaborators where book_id = p_book)
     + (select count(*) from public.book_invitations
         where book_id = p_book and accepted_at is null and expires_at > now()) >= 3 then
    raise exception 'collaborator_limit' using errcode = 'P0001';
  end if;

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.book_invitations (book_id, email, role, token_hash, invited_by)
  values (p_book, v_email, p_role, encode(sha256(convert_to(v_token, 'utf8')), 'hex'), v_uid);
  insert into private.invitation_sends (user_id) values (v_uid);

  return v_token;
end;
$$;
