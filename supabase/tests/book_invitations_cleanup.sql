-- Проверка 20261207100000_book_invitations_cleanup.sql. Запускать в изолированном окружении.
begin;

do $$
declare
  o uuid := gen_random_uuid();
  book uuid;
  fresh uuid; expired_recent uuid; expired_old uuid; accepted uuid;
  n int;
begin
  insert into auth.users (id, email) values (o, 'o-' || o || '@example.test');
  insert into public.profiles (user_id) values (o) on conflict (user_id) do nothing;
  insert into public.books (user_id, title) values (o, 'Книга') returning id into book;

  -- действующее приглашение
  insert into public.book_invitations (book_id, email, role, token_hash, invited_by, expires_at)
  values (book, 'a@example.test', 'editor', 'h-fresh-' || o, o, now() + interval '3 days')
  returning id into fresh;
  -- истекло 5 дней назад: остаётся (30 дней ещё не прошло)
  insert into public.book_invitations (book_id, email, role, token_hash, invited_by, expires_at)
  values (book, 'b@example.test', 'editor', 'h-recent-' || o, o, now() - interval '5 days')
  returning id into expired_recent;
  -- истекло 31 день назад: удаляется
  insert into public.book_invitations (book_id, email, role, token_hash, invited_by, expires_at)
  values (book, 'c@example.test', 'editor', 'h-old-' || o, o, now() - interval '31 days')
  returning id into expired_old;
  -- принято: запись остаётся, адрес обнуляется
  insert into public.book_invitations (book_id, email, role, token_hash, invited_by, expires_at, accepted_at, accepted_by)
  values (book, 'd@example.test', 'editor', 'h-acc-' || o, o, now() - interval '40 days', now() - interval '45 days', o)
  returning id into accepted;

  perform private.cleanup_book_invitations();

  select count(*) into n from public.book_invitations where id = expired_old;
  if n <> 0 then raise exception 'old expired invitation not deleted'; end if;
  select count(*) into n from public.book_invitations where id in (fresh, expired_recent);
  if n <> 2 then raise exception 'fresh or recently expired invitation deleted (%)', n; end if;
  select count(*) into n from public.book_invitations where id = fresh and email = 'a@example.test';
  if n <> 1 then raise exception 'email of pending invitation must stay'; end if;
  select count(*) into n from public.book_invitations where id = accepted and email is null;
  if n <> 1 then raise exception 'accepted invitation email not cleared'; end if;

  -- клиент не может вызвать очистку
  execute 'set local role authenticated';
  begin
    perform private.cleanup_book_invitations();
    raise exception 'authenticated can call cleanup';
  exception when insufficient_privilege then
    null;
  end;
end $$;

rollback;
