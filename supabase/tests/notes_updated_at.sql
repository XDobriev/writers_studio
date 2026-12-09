-- Проверка 20261209000000_notes_updated_at.sql. Запускать в изолированном окружении.
begin;

do $$
declare
  u uuid := gen_random_uuid();
  book uuid; note uuid; touched timestamptz;
begin
  insert into auth.users (id, email) values (u, 'u-' || u || '@example.test');
  insert into public.profiles (user_id) values (u) on conflict (user_id) do nothing;
  insert into public.books (user_id, title) values (u, 'Книга') returning id into book;
  insert into public.notes (user_id, book_id, text, updated_at)
    values (u, book, 'Было', '2000-01-01') returning id into note;

  perform set_config('request.jwt.claims',
    json_build_object('sub', u, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  update public.notes set text = 'Стало' where id = note returning updated_at into touched;
  assert touched > '2000-01-02'::timestamptz, 'правка заметки не сдвинула updated_at';

  -- запись по устаревшей версии не находит строку
  update public.notes set text = 'Поверх старой' where id = note and updated_at = '2000-01-01';
  assert (select text from public.notes where id = note) = 'Стало', 'запись по старой версии прошла';
end $$;

rollback;
