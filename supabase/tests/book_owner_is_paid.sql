-- Проверка 20261207220000_book_owner_is_paid.sql: участник книги узнаёт только, платный ли
-- тариф владельца. Запускать в изолированном окружении.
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
  book uuid;
  who uuid;
begin
  insert into auth.users (id, email) values
    (o, 'o-' || o || '@example.test'), (e, 'e-' || e || '@example.test'),
    (v, 'v-' || v || '@example.test'), (s, 's-' || s || '@example.test');
  insert into public.profiles (user_id) values (o), (e), (v), (s)
    on conflict (user_id) do nothing;
  insert into public.books (user_id, title) values (o, 'Книга') returning id into book;
  insert into public.book_collaborators (book_id, user_id, role) values
    (book, e, 'editor'), (book, v, 'viewer');

  -- Свой тариф участника не влияет: владелец бесплатный, редактор платный.
  update public.profiles set plan = 'lifetime' where user_id = e;
  foreach who in array array[o, e, v] loop
    perform pg_temp.act(who);
    if public.book_owner_is_paid(book) is distinct from false then
      raise exception 'бесплатный владелец: участник получил не false';
    end if;
    execute 'reset role';
  end loop;

  update public.profiles set plan = 'pro', plan_expires_at = now() + interval '30 days' where user_id = o;
  update public.profiles set plan = 'free' where user_id = e;
  foreach who in array array[o, e, v] loop
    perform pg_temp.act(who);
    if public.book_owner_is_paid(book) is distinct from true then
      raise exception 'платный владелец: участник получил не true';
    end if;
    execute 'reset role';
  end loop;

  -- Окончившаяся подписка — бесплатный тариф.
  update public.profiles set plan_expires_at = now() - interval '1 day' where user_id = o;
  perform pg_temp.act(e);
  if public.book_owner_is_paid(book) is distinct from false then
    raise exception 'истёкшая подписка владельца: получено не false';
  end if;

  -- Посторонний и несуществующая книга не отличаются: ответа нет.
  execute 'reset role';
  update public.profiles set plan = 'lifetime', plan_expires_at = null where user_id = o;
  perform pg_temp.act(s);
  if public.book_owner_is_paid(book) is not null
     or public.book_owner_is_paid(gen_random_uuid()) is not null then
    raise exception 'посторонний узнал тариф владельца';
  end if;

  -- Убранный соавтор теряет и этот ответ.
  execute 'reset role';
  delete from public.book_collaborators where book_id = book and user_id = e;
  perform pg_temp.act(e);
  if public.book_owner_is_paid(book) is not null then
    raise exception 'убранный редактор видит тариф владельца';
  end if;
  execute 'reset role';

  if has_function_privilege('anon', 'public.book_owner_is_paid(uuid)', 'execute') then
    raise exception 'anon может вызывать book_owner_is_paid';
  end if;
end $$;

rollback;
