-- Энциклопедия книги: права, лимит бесплатного тарифа, перенос в продолжение, удаление аккаунта соавтора.
-- Запускать в изолированном окружении.
begin;

create or replace function pg_temp.act(p_uid uuid, p_email text default null) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated', 'email', p_email)::text, true);
  execute 'set local role authenticated';
end $$;

do $$
declare
  o uuid := gen_random_uuid(); -- владелец
  e uuid := gen_random_uuid(); -- редактор
  v uuid := gen_random_uuid(); -- читатель
  x uuid := gen_random_uuid(); -- посторонний
  book uuid; own uuid; copy uuid; bare uuid; art uuid; e_art uuid; tok text; n int; r record;
begin
  insert into auth.users (id, email)
    select u, u || '@example.test' from unnest(array[o, e, v, x]) u;
  insert into public.profiles (user_id) select u from unnest(array[o, e, v, x]) u on conflict (user_id) do nothing;

  perform pg_temp.act(o);
  insert into public.books (user_id, title) values (o, 'Папка без номера') returning id into book;
  insert into public.encyclopedia_articles (book_id, user_id, title, aliases, category, body, match_lowercase)
    values (book, o, 'Синяя папка', '{"дело без номера"}', 'Улики', E'Первый абзац.\nВторой.', false)
    returning id into art;
  tok := public.create_book_invitation(book, null, 'editor');
  perform pg_temp.act(e, e || '@example.test');
  perform public.accept_book_invitation(tok);
  perform pg_temp.act(o);
  tok := public.create_book_invitation(book, null, 'viewer');
  perform pg_temp.act(v, v || '@example.test');
  perform public.accept_book_invitation(tok);

  -- значения по умолчанию
  perform pg_temp.act(e, e || '@example.test');
  insert into public.encyclopedia_articles (book_id, user_id) values (book, e) returning * into r;
  e_art := r.id;
  if r.title <> '' or r.aliases <> '{}' or r.category is not null or r.body <> '' or not r.match_lowercase then
    raise exception 'unexpected defaults: %', r;
  end if;

  -- редактор правит, но не присваивает и не уносит строку
  insert into public.books (user_id, title) values (e, 'Своя') returning id into own;
  update public.encyclopedia_articles set category = 'Архив', user_id = e, book_id = own where id = art;
  perform pg_temp.act(o);
  select * into r from public.encyclopedia_articles where id = art;
  if r.category is distinct from 'Архив' then raise exception 'editor cannot edit'; end if;
  if r.user_id <> o or r.book_id <> book then raise exception 'editor took the article over'; end if;
  if r.updated_at is null then raise exception 'no updated_at'; end if;

  -- читатель только читает
  perform pg_temp.act(v, v || '@example.test');
  if (select count(*) from public.encyclopedia_articles where book_id = book) <> 2 then raise exception 'viewer cannot read'; end if;
  update public.encyclopedia_articles set title = 'x' where id = art;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'viewer edited'; end if;
  delete from public.encyclopedia_articles where id = art;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'viewer deleted'; end if;
  begin
    insert into public.encyclopedia_articles (book_id, user_id, title) values (book, v, 'x');
    raise exception 'viewer inserted';
  exception when insufficient_privilege then null;
  end;

  -- посторонний и гость не видят ничего
  perform pg_temp.act(x);
  if exists (select 1 from public.encyclopedia_articles) then raise exception 'stranger reads'; end if;
  begin
    insert into public.encyclopedia_articles (book_id, user_id, title) values (book, x, 'x');
    raise exception 'stranger inserted';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  if has_table_privilege('anon', 'public.encyclopedia_articles', 'select, insert, update, delete') then
    raise exception 'anon has access';
  end if;
  if has_table_privilege('authenticated', 'public.encyclopedia_articles', 'truncate') then
    raise exception 'authenticated can truncate';
  end if;

  -- лимит считается по книге: две статьи уже есть, одна из них редактора
  perform pg_temp.act(o);
  insert into public.encyclopedia_articles (book_id, user_id, title)
    select book, o, 'Статья ' || g from generate_series(3, 10) g;
  begin
    insert into public.encyclopedia_articles (book_id, user_id, title) values (book, o, 'Одиннадцатая');
    raise exception 'free limit let the 11th article in';
  exception when raise_exception then
    if sqlerrm <> 'plan_limit' then raise; end if;
  end;
  -- тариф редактора ничего не меняет, решает владелец
  execute 'reset role';
  update public.profiles set plan = 'lifetime' where user_id = e;
  perform pg_temp.act(e, e || '@example.test');
  begin
    insert into public.encyclopedia_articles (book_id, user_id, title) values (book, e, 'Одиннадцатая');
    raise exception 'editor plan lifted the limit';
  exception when raise_exception then
    if sqlerrm <> 'plan_limit' then raise; end if;
  end;
  execute 'reset role';
  update public.profiles set plan = 'free' where user_id = e;
  update public.profiles set plan = 'lifetime' where user_id = o;
  perform pg_temp.act(e, e || '@example.test');
  insert into public.encyclopedia_articles (book_id, user_id, title) values (book, e, 'Одиннадцатая');
  -- Pro закончился: статьи сверх лимита правятся
  execute 'reset role';
  update public.profiles set plan = 'free' where user_id = o;
  perform pg_temp.act(o);
  update public.encyclopedia_articles set body = 'Правка' where book_id = book and title = 'Одиннадцатая';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'article over the limit is read-only'; end if;
  execute 'reset role';
  update public.profiles set plan = 'lifetime' where user_id = o;

  -- продолжение серии
  perform pg_temp.act(o);
  insert into public.books (user_id, title) values (o, 'Без статей') returning id into bare;
  perform public.duplicate_book_content(book, bare, true, true, true, true);
  if exists (select 1 from public.encyclopedia_articles where book_id = bare) then raise exception 'copied without asking'; end if;
  insert into public.books (user_id, title) values (o, 'Продолжение') returning id into copy;
  perform public.duplicate_book_content(p_source => book, p_target => copy, p_characters => false,
    p_locations_map => false, p_notes => false, p_timeline => false, p_encyclopedia => true);
  if (select count(*) from public.encyclopedia_articles where book_id = copy) <> 11 then raise exception 'articles not copied'; end if;
  select * into r from public.encyclopedia_articles where book_id = copy and title = 'Синяя папка';
  if r.id = art or r.user_id <> o or r.aliases <> '{"дело без номера"}' or r.category <> 'Архив'
     or r.body <> E'Первый абзац.\nВторой.' or r.match_lowercase then
    raise exception 'copy differs: %', r;
  end if;
  begin
    perform public.duplicate_book_content(book, copy, false, false, false, false, true);
    raise exception 'copied twice';
  exception when raise_exception then
    if sqlerrm <> 'target not empty' then raise; end if;
  end;
  execute 'reset role';
  if has_function_privilege('anon', 'public.duplicate_book_content(uuid, uuid, boolean, boolean, boolean, boolean, boolean)', 'execute') then
    raise exception 'anon can copy books';
  end if;
  -- одна сигнатура: с двумя PostgREST не выберет, какую вызвать
  if (select count(*) from pg_proc where proname = 'duplicate_book_content') <> 1 then raise exception 'two overloads'; end if;

  -- аккаунт редактора удалён, его статьи остались владельцу
  set local role supabase_auth_admin;
  delete from auth.users where id = e;
  reset role;
  if (select user_id from public.encyclopedia_articles where id = e_art) is distinct from o then
    raise exception 'editor articles are lost';
  end if;
end $$;

rollback;
