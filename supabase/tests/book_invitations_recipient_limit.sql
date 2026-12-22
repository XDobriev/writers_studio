-- На один адрес не больше 2 приглашений в сутки со всех аккаунтов.
-- Проверка 20261222191000_invitation_recipient_limit.sql. Запускать в изолированном окружении.
begin;

create or replace function pg_temp.act(p_uid uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

-- 'ok' или текст отказа.
create or replace function pg_temp.try(p_book uuid, p_email text) returns text
language plpgsql as $$
begin
  perform public.create_book_invitation(p_book, p_email, 'viewer');
  return 'ok';
exception when others then
  return sqlerrm;
end $$;

do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  book_a uuid; book_b uuid;
begin
  insert into auth.users (id, email) values
    (a, 'a-' || a || '@example.test'), (b, 'b-' || b || '@example.test');
  insert into public.profiles (user_id) values (a), (b) on conflict (user_id) do nothing;

  perform pg_temp.act(a);
  insert into public.books (user_id, title) values (a, 'Книга') returning id into book_a;
  if pg_temp.try(book_a, 'Victim@example.test') <> 'ok' then raise exception 'first invite refused'; end if;
  if pg_temp.try(book_a, 'victim@example.test') <> 'ok' then raise exception 'second invite refused'; end if;
  if pg_temp.try(book_a, 'victim@example.test') <> 'recipient_limit' then raise exception 'third invite allowed'; end if;
  if pg_temp.try(book_a, 'victim+x@example.test') <> 'recipient_limit' then raise exception 'plus tag bypasses the limit'; end if;
  if (select count(*) from public.list_book_collaborators(book_a) where kind = 'invitation') <> 1 then
    raise exception 'refused invite changed the pending invitations';
  end if;

  -- другой аккаунт на тот же адрес
  perform pg_temp.act(b);
  insert into public.books (user_id, title) values (b, 'Книга') returning id into book_b;
  if pg_temp.try(book_b, 'victim@example.test') <> 'recipient_limit' then raise exception 'another account bypasses the limit'; end if;
  -- другой адрес и приглашение по ссылке без письма лимит не трогает
  if pg_temp.try(book_b, 'other@example.test') <> 'ok' then raise exception 'other address refused'; end if;
  if pg_temp.try(book_b, null) <> 'ok' then raise exception 'link invite refused'; end if;

  -- через сутки адрес освобождается, а старые записи удалены
  execute 'reset role';
  update private.invitation_sends set created_at = now() - interval '25 hours';
  perform pg_temp.act(a);
  if pg_temp.try(book_a, 'victim@example.test') <> 'ok' then raise exception 'limit is not released after a day'; end if;
  execute 'reset role';
  if (select count(*) from private.invitation_sends) <> 1 then raise exception 'old rows are kept'; end if;
  if exists (select 1 from private.invitation_sends where email_hash like '%@%') then
    raise exception 'address stored in the send log';
  end if;
end $$;

rollback;
