-- Проверка 20261222190000_rotate_share_link_on_member_removal.sql и 20261225160500_rotate_share_link_on_account_deletion.sql. Запускать в изолированном окружении.
begin;

create or replace function pg_temp.act(p_uid uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

do $$
declare
  o uuid := gen_random_uuid();   -- владелец
  e uuid := gen_random_uuid();   -- редактор
  v uuid := gen_random_uuid();   -- читатель
  s uuid := gen_random_uuid();   -- посторонний
  book uuid; bare uuid; old_token uuid; t uuid;
begin
  insert into auth.users (id, email) values
    (o, 'o-' || o || '@example.test'), (e, 'e-' || e || '@example.test'),
    (v, 'v-' || v || '@example.test'), (s, 's-' || s || '@example.test');
  insert into public.profiles (user_id, plan) values (o, 'lifetime'), (e, 'free'), (v, 'free'), (s, 'free')
    on conflict (user_id) do update set plan = excluded.plan;

  insert into public.books (user_id, title, share_token) values (o, 'Книга', gen_random_uuid())
    returning id, share_token into book, old_token;
  insert into public.books (user_id, title) values (o, 'Без ссылки') returning id into bare;
  insert into public.book_collaborators (book_id, user_id, role)
    values (book, e, 'editor'), (book, v, 'viewer'), (bare, e, 'editor');

  -- у убранного редактора и постороннего есть ещё по непринятому приглашению
  insert into public.book_invitations (book_id, email, role, token_hash, invited_by) values
    (book, 'e-' || e || '@example.test', 'editor', md5(e::text), o),
    (book, 's-' || s || '@example.test', 'viewer', md5(s::text), o),
    (book, null, 'viewer', md5(v::text), o);

  -- соавтор выходит сам: прежняя ссылка у него не остаётся
  perform pg_temp.act(v);
  perform public.remove_book_collaborator(book, v);
  reset role;
  select share_token into t from public.books where id = book;
  if t is null or t = old_token then raise exception 'ссылка не заменена после выхода соавтора'; end if;
  old_token := t;

  -- владелец «убирает» того, кто не соавтор: ничего не меняется
  perform pg_temp.act(o);
  perform public.remove_book_collaborator(book, s);
  reset role;
  select share_token into t from public.books where id = book;
  if t is distinct from old_token then raise exception 'ссылка сменилась без удаления соавтора'; end if;

  -- владелец убирает редактора: прежняя ссылка не открывается, новая есть
  perform pg_temp.act(o);
  perform public.remove_book_collaborator(book, e);
  reset role;
  select share_token into t from public.books where id = book;
  if t is null or t = old_token then raise exception 'ссылка не заменена после удаления соавтора'; end if;

  -- по оставшемуся приглашению убранный не вернётся; чужие приглашения не тронуты
  if exists (select 1 from public.book_invitations where book_id = book and email = 'e-' || e || '@example.test') then
    raise exception 'убранный соавтор может принять второе приглашение';
  end if;
  if (select count(*) from public.book_invitations where book_id = book) <> 2 then
    raise exception 'удалены чужие приглашения';
  end if;

  -- у книги без ссылки она не появляется
  perform pg_temp.act(o);
  perform public.remove_book_collaborator(bare, e);
  reset role;
  if (select share_token from public.books where id = bare) is not null then
    raise exception 'появилась ссылка, которую владелец не создавал';
  end if;

  -- соавтор удалил аккаунт: ссылка тоже меняется
  insert into public.book_collaborators (book_id, user_id, role) values (book, v, 'viewer');
  select share_token into old_token from public.books where id = book;
  delete from auth.users where id = v;
  if exists (select 1 from public.book_collaborators where user_id = v) then raise exception 'соавтор остался после удаления аккаунта'; end if;
  select share_token into t from public.books where id = book;
  if t is null or t = old_token then raise exception 'ссылка не заменена после удаления аккаунта соавтора'; end if;

  -- владелец удаляет аккаунт вместе с книгой, у которой есть соавтор
  insert into public.book_collaborators (book_id, user_id, role) values (book, s, 'viewer');
  delete from auth.users where id = o;
  if exists (select 1 from public.books where id = book) then raise exception 'книга осталась после удаления владельца'; end if;
end $$;

rollback;
