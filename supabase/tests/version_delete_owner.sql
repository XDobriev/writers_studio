-- Версии главы удаляет только владелец книги. Проверка 20261223120000_version_delete_owner_only.sql.
-- Запускать в изолированном окружении.
begin;

create or replace function pg_temp.act(p_uid uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

do $$
declare
  o uuid := gen_random_uuid();   -- владелец
  e uuid := gen_random_uuid();   -- редактор
  book uuid; ch uuid; mine uuid; theirs uuid;
begin
  insert into auth.users (id, email) values
    (o, 'o-' || o || '@example.test'), (e, 'e-' || e || '@example.test');
  insert into public.profiles (user_id, plan) values (o, 'lifetime'), (e, 'free')
    on conflict (user_id) do update set plan = excluded.plan;
  insert into public.books (user_id, title) values (o, 'Книга') returning id into book;
  insert into public.book_collaborators (book_id, user_id, role) values (book, e, 'editor');

  perform pg_temp.act(o);
  insert into public.chapters (book_id, user_id, title) values (book, o, 'Глава') returning id into ch;
  insert into public.chapter_versions (chapter_id, user_id, content, trigger, label)
    values (ch, o, 'текст владельца', 'manual', 'v1') returning id into mine;

  -- редактор создаёт свои версии, но не удаляет ни их, ни чужие
  perform pg_temp.act(e);
  insert into public.chapter_versions (chapter_id, user_id, content, trigger, label)
    values (ch, e, 'текст редактора', 'manual', 'v2') returning id into theirs;
  delete from public.chapter_versions where chapter_id = ch;
  reset role;
  if (select count(*) from public.chapter_versions where chapter_id = ch) <> 2 then
    raise exception 'редактор удалил версии';
  end if;

  perform pg_temp.act(o);
  delete from public.chapter_versions where id = theirs;
  reset role;
  if (select count(*) from public.chapter_versions where chapter_id = ch) <> 1 then
    raise exception 'владелец не может удалить версию';
  end if;
end $$;

rollback;
