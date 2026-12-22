-- Лимит 20 приглашений в сутки не обнуляется повторным приглашением, отзывом и удалением книги.
-- Запускать в изолированном окружении.
begin;

create or replace function pg_temp.act(p_uid uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

-- Пытается пригласить n раз на разные адреса (отзывая принятое в счёт), возвращает число
-- успешных до отказа rate_limit.
create or replace function pg_temp.invite(p_book uuid, p_email text, p_n int) returns int
language plpgsql as $$
declare v_sent int := 0; r record;
begin
  for i in 1..p_n loop
    perform public.create_book_invitation(p_book, i || '-' || p_email, 'viewer');
    for r in select id from public.list_book_collaborators(p_book) where kind = 'invitation' loop
      perform public.revoke_book_invitation(r.id);
    end loop;
    v_sent := v_sent + 1;
  end loop;
  return v_sent;
exception when others then
  if sqlerrm <> 'rate_limit' then raise; end if;
  -- откат блока отменяет и сами приглашения, поэтому считаем только переменную
  return v_sent;
end $$;

do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  book uuid; n int; i int; r record;
begin
  insert into auth.users (id, email) values
    (a, 'a-' || a || '@example.test'), (b, 'b-' || b || '@example.test'), (c, 'c-' || c || '@example.test');
  insert into public.profiles (user_id) values (a), (b), (c) on conflict (user_id) do nothing;

  -- двадцать первое приглашение за сутки
  perform pg_temp.act(a);
  insert into public.books (user_id, title) values (a, 'Книга') returning id into book;
  n := pg_temp.invite(book, 'same@example.test', 25);
  if n <> 20 then raise exception '% sends instead of 20', n; end if;

  -- отзыв приглашения не возвращает попытку
  perform pg_temp.act(b);
  insert into public.books (user_id, title) values (b, 'Книга') returning id into book;
  for i in 1..20 loop
    perform public.create_book_invitation(book, i || '-revoked@example.test', 'viewer');
    for r in select id from public.list_book_collaborators(book) where kind = 'invitation' loop
      perform public.revoke_book_invitation(r.id);
    end loop;
  end loop;
  if pg_temp.invite(book, 'revoked@example.test', 1) <> 0 then raise exception 'revoke resets the daily limit'; end if;

  -- удаление книги не возвращает попытки
  perform pg_temp.act(c);
  insert into public.books (user_id, title) values (c, 'Книга') returning id into book;
  perform pg_temp.invite(book, 'deleted@example.test', 20);
  delete from public.books where id = book;
  insert into public.books (user_id, title) values (c, 'Новая') returning id into book;
  if pg_temp.invite(book, 'deleted@example.test', 1) <> 0 then raise exception 'deleting the book resets the daily limit'; end if;

  -- через сутки лимит освобождается
  execute 'reset role';
  update private.invitation_sends set created_at = now() - interval '25 hours' where user_id = c;
  perform pg_temp.act(c);
  if pg_temp.invite(book, 'deleted@example.test', 1) <> 1 then raise exception 'limit is not released after a day'; end if;

  -- клиенту журнал недоступен
  begin
    perform 1 from private.invitation_sends;
    raise exception 'client can read the send log';
  exception when insufficient_privilege then null;
  end;
end $$;

rollback;
