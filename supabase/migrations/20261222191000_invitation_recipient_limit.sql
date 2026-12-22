-- Суточный лимит приглашений считался только на отправителя, а аккаунт заводится без подтверждения
-- почты. Теперь на один адрес — не больше 2 приглашений в сутки со всех аккаунтов.
-- В журнале хранится не адрес, а sha256 его единого вида (Gmail и Яндекс доставляют разные записи
-- в один ящик). Записи старше суток удаляются при следующем приглашении и ежедневной очисткой.
-- Права функции сохраняются: CREATE OR REPLACE.
-- Не применять в проде без разрешения владельца. Проверка:
-- supabase/tests/book_invitations_recipient_limit.sql.
--
-- ROLLBACK: вернуть create_book_invitation из 20261208000000_invitation_send_log.sql;
--           alter table private.invitation_sends drop column email_hash;
--           вернуть private.cleanup_book_invitations из 20261207100000_book_invitations_cleanup.sql

alter table private.invitation_sends add column if not exists email_hash text;
create index if not exists invitation_sends_email_idx on private.invitation_sends (email_hash, created_at)
  where email_hash is not null;

create or replace function public.create_book_invitation(
  p_book uuid, p_email text, p_role text
) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_local  text;
  v_domain text;
  v_hash   text;
  v_token  text;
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
  -- Скобки, кавычки и разделители отклоняются: «x<имя@почта>» — тот же ящик под новой строкой.
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or v_email ~ '[]<>()[,;:"\\]' or right(v_email, 1) = '.') then
    raise exception 'invalid email' using errcode = '22023';
  end if;

  -- Лимиты: не более 20 приглашений в сутки и 3 соавторов+ожидающих на книгу.
  -- Замок: параллельные запросы не должны видеть один и тот же счётчик.
  perform pg_advisory_xact_lock(hashtext('invite:' || v_uid::text));
  delete from private.invitation_sends where created_at <= now() - interval '1 day';
  if (select count(*) from private.invitation_sends where user_id = v_uid) >= 20 then
    raise exception 'rate_limit' using errcode = 'P0001';
  end if;

  if v_email is not null then
    -- Один ящик под разными строками. Только для хеша: письмо уходит на введённый адрес.
    v_local := regexp_replace(split_part(v_email, '@', 1), '\+.*$', '');
    v_domain := split_part(v_email, '@', 2);
    if v_domain in ('gmail.com', 'googlemail.com') then
      v_domain := 'gmail.com';
      v_local := replace(v_local, '.', '');
    elsif v_domain in ('yandex.ru', 'ya.ru', 'yandex.com', 'yandex.by', 'yandex.kz', 'yandex.ua', 'narod.ru') then
      v_domain := 'yandex.ru';
      v_local := replace(v_local, '.', '-');
    end if;
    v_hash := encode(sha256(convert_to(v_local || '@' || v_domain, 'utf8')), 'hex');
    perform pg_advisory_xact_lock(hashtext('invite-to:' || v_hash));
    if (select count(*) from private.invitation_sends where email_hash = v_hash) >= 2 then
      raise exception 'recipient_limit' using errcode = 'P0001';
    end if;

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
  insert into private.invitation_sends (user_id, email_hash) values (v_uid, v_hash);

  return v_token;
end;
$$;

create or replace function private.cleanup_book_invitations()
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.book_invitations
   where accepted_at is null
     and expires_at < now() - interval '30 days';

  update public.book_invitations
     set email = null
   where accepted_at is not null
     and email is not null;

  -- Хеши адресов нужны только для суточного лимита.
  delete from private.invitation_sends where created_at <= now() - interval '1 day';
end;
$$;
