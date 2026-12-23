-- Копии главы нельзя обесценить подменой даты и занять id главы из корзины.
-- Проверка 20261223120000_version_delete_owner_only.sql. Запускать в изолированном окружении.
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
  book uuid; other uuid; ch uuid; spare uuid; trash uuid; refused boolean;
  copy uuid := gen_random_uuid();   -- id копии, который клиент вывел из текста
begin
  insert into auth.users (id, email) values
    (o, 'o-' || o || '@example.test'), (e, 'e-' || e || '@example.test');
  insert into public.profiles (user_id, plan) values (o, 'lifetime'), (e, 'free')
    on conflict (user_id) do update set plan = excluded.plan;
  insert into public.books (user_id, title) values (o, 'Книга') returning id into book;
  insert into public.books (user_id, title) values (e, 'Своя') returning id into other;
  insert into public.book_collaborators (book_id, user_id, role) values (book, e, 'editor');

  perform pg_temp.act(o);
  insert into public.chapters (book_id, user_id, title) values (book, o, 'Глава') returning id into ch;

  perform pg_temp.act(e);
  -- дату копии задаёт только сервер
  refused := false;
  begin
    insert into public.chapter_versions (chapter_id, user_id, content, trigger, created_at)
      values (ch, e, 'из будущего', 'manual', now() + interval '10 years');
  exception when insufficient_privilege then refused := true;
  end;
  if not refused then raise exception 'редактор задал дату копии'; end if;

  -- обычная вставка клиента работает, в том числе со своим id: повтор отправки получает 23505
  insert into public.chapter_versions (id, chapter_id, user_id, content, word_count, label, trigger)
    values (copy, ch, e, 'текст редактора', 2, 'Из другого окна · 10:00', 'manual');
  refused := false;
  begin
    insert into public.chapter_versions (id, chapter_id, user_id, content, trigger)
      values (copy, ch, e, 'повтор', 'manual');
  exception when unique_violation then refused := true;
  end;
  if not refused then raise exception 'повтор с тем же id не отклонён'; end if;

  -- глава в корзине: её id не занять в другой книге
  delete from public.chapters where id = ch;

  refused := false;
  begin
    insert into public.chapters (id, book_id, user_id, title) values (ch, other, e, 'захват');
  exception when raise_exception then refused := true;
  end;
  if not refused then raise exception 'id главы из корзины занят вставкой'; end if;

  insert into public.chapters (book_id, user_id, title) values (other, e, 'моя') returning id into spare;
  refused := false;
  begin
    update public.chapters set id = ch where id = spare;
  exception when raise_exception then refused := true;
  end;
  if not refused then raise exception 'id главы из корзины занят переименованием'; end if;

  -- заодно указанная чужая книга не обходит запрет: перенос всё равно отменит keep_user_id
  refused := false;
  begin
    update public.chapters set id = ch, book_id = book where id = spare;
  exception when raise_exception then refused := true;
  end;
  if not refused then raise exception 'id главы из корзины занят переименованием с подменой книги'; end if;

  -- id копии из корзины занят в своей книге: восстановление всё равно проходит
  insert into public.chapter_versions (id, chapter_id, user_id, content, trigger)
    values (copy, spare, e, 'захват id копии', 'manual');

  perform pg_temp.act(o);
  select d.id into trash from public.list_deleted_chapters(book) d where d.chapter_id = ch;
  perform public.restore_deleted_chapter(trash);
  reset role;
  if (select count(*) from public.chapter_versions where chapter_id = ch) <> 1 then
    raise exception 'копии не вернулись вместе с главой';
  end if;
end $$;

rollback;
