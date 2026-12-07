-- Проверка 20261207180000_sample_book_slot.sql. Запускать в изолированном окружении.
begin;

create or replace function pg_temp.act(p_uid uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

-- true, только если запрос упал именно с ожидаемым сообщением
create or replace function pg_temp.raises(p_sql text, p_message text) returns boolean
language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return sqlerrm = p_message;
end $$;

do $$
declare
  u uuid := gen_random_uuid();
  demo uuid; own uuid;
begin
  insert into auth.users (id, email) values (u, 'u-' || u || '@example.test');
  insert into public.profiles (user_id) values (u) on conflict (user_id) do nothing;
  perform pg_temp.act(u);

  -- демо не занимает слот своей книги
  insert into public.books (user_id, title, is_sample) values (u, 'Демо', true) returning id into demo;
  insert into public.books (user_id, title) values (u, 'Своя') returning id into own;

  -- на Free по одной книге каждого вида
  assert pg_temp.raises(format('insert into public.books (user_id, title) values (%L, %L)', u, 'Вторая'), 'plan_limit'),
    'вторая своя книга прошла';
  assert pg_temp.raises(format('insert into public.books (user_id, title, is_sample) values (%L, %L, true)', u, 'Демо 2'), 'plan_limit'),
    'второе демо прошло';

  -- признак не переключается, иначе слот освобождался бы снова и снова
  assert pg_temp.raises(format('update public.books set is_sample = false where id = %L', demo), 'is_sample_immutable'),
    'демо превращается в свою книгу';
  assert pg_temp.raises(format('update public.books set is_sample = true where id = %L', own), 'is_sample_immutable'),
    'своя книга превращается в демо';

  -- обычная правка демо-книги работает
  update public.books set title = 'Демо, переименовано' where id = demo;

  -- обратный порядок: своя книга уже есть — демо всё равно открывается
  delete from public.books where id = demo;
  insert into public.books (user_id, title, is_sample) values (u, 'Демо снова', true);
end $$;

rollback;
