-- Проверка 20261206190000_book_collaborators.sql. Запускать в изолированном окружении.
begin;

create or replace function pg_temp.act(p_uid uuid, p_email text default null) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated', 'email', p_email)::text, true);
  execute 'set local role authenticated';
end $$;

create or replace function pg_temp.fails(p_sql text) returns boolean
language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return true;
end $$;

do $$
declare
  o uuid := gen_random_uuid();   -- владелец
  e uuid := gen_random_uuid();   -- редактор
  v uuid := gen_random_uuid();   -- читатель
  s uuid := gen_random_uuid();   -- посторонний
  book uuid; ch uuid; ch2 uuid; t_ed text; t_view text; n int; usr uuid; ver uuid; spoof uuid;
begin
  insert into auth.users (id, email) values
    (o, 'o-' || o || '@example.test'), (e, 'e-' || e || '@example.test'),
    (v, 'v-' || v || '@example.test'), (s, 's-' || s || '@example.test');
  insert into public.profiles (user_id) values (o), (e), (v), (s)
    on conflict (user_id) do nothing;

  -- владелец создаёт книгу, главы и героя
  perform pg_temp.act(o);
  insert into public.books (user_id, title) values (o, 'Книга') returning id into book;
  insert into public.chapters (book_id, user_id, title) values (book, o, 'Глава 1') returning id into ch;
  insert into public.chapters (book_id, user_id, title) values (book, o, 'Глава 2') returning id into ch2;
  insert into public.characters (book_id, user_id, name) values (book, o, 'Герой');

  -- до приглашения посторонние ничего не видят
  perform pg_temp.act(e);
  select count(*) into n from public.chapters where book_id = book;
  if n <> 0 then raise exception 'stranger sees chapters before invite'; end if;

  -- приглашения: редактор по email, читатель по ссылке
  perform pg_temp.act(o);
  t_ed := public.create_book_invitation(book, 'E-' || e || '@Example.test', 'editor');
  t_view := public.create_book_invitation(book, null, 'viewer');
  if length(t_ed) < 60 then raise exception 'token too short'; end if;
  if pg_temp.fails($q$ select 1 from public.book_invitations $q$) = false then
    raise exception 'owner can read book_invitations directly';
  end if;
  if not pg_temp.fails(format($q$ select public.create_book_invitation(%L, 'x@y.test', 'owner') $q$, book)) then
    raise exception 'invalid role accepted';
  end if;

  -- чужой аккаунт не может принять приглашение, выписанное на другой email
  perform pg_temp.act(s, 's@example.test');
  if not pg_temp.fails(format($q$ select public.accept_book_invitation(%L) $q$, t_ed)) then
    raise exception 'stranger accepted email-bound invitation';
  end if;
  if not pg_temp.fails($q$ select public.accept_book_invitation('nope') $q$) then
    raise exception 'garbage token accepted';
  end if;

  -- владелец не может принять своё приглашение
  perform pg_temp.act(o, 'o-' || o || '@example.test');
  if not pg_temp.fails(format($q$ select public.accept_book_invitation(%L) $q$, t_view)) then
    raise exception 'owner accepted own invitation';
  end if;

  -- редактор принимает; повторное использование токена невозможно
  perform pg_temp.act(e, 'e-' || e || '@example.test');
  if public.accept_book_invitation(t_ed) <> book then raise exception 'accept returned wrong book'; end if;
  if not pg_temp.fails(format($q$ select public.accept_book_invitation(%L) $q$, t_ed)) then
    raise exception 'token reused';
  end if;

  perform pg_temp.act(v, 'v@example.test');
  perform public.accept_book_invitation(t_view);

  -- таблица соавторов: участник видит свою строку, владелец — всех, прямая запись закрыта
  perform pg_temp.act(e);
  select count(*) into n from public.book_collaborators where book_id = book;
  if n <> 1 then raise exception 'editor sees % collaborator rows', n; end if;
  if not pg_temp.fails(format($q$ insert into public.book_collaborators (book_id, user_id, role) values (%L, %L, 'editor') $q$, book, s)) then
    raise exception 'direct insert into book_collaborators allowed';
  end if;
  if not pg_temp.fails(format($q$ update public.book_collaborators set role = 'viewer' where book_id = %L $q$, book)) then
    raise exception 'direct update of book_collaborators allowed';
  end if;
  perform pg_temp.act(o);
  select count(*) into n from public.book_collaborators where book_id = book;
  if n <> 2 then raise exception 'owner sees % collaborator rows', n; end if;
  perform pg_temp.act(s);
  select count(*) into n from public.book_collaborators where book_id = book;
  if n <> 0 then raise exception 'stranger sees % collaborator rows', n; end if;

  -- редактор: видит, правит, создаёт; автор строки не меняется
  perform pg_temp.act(e);
  select count(*) into n from public.chapters where book_id = book;
  if n <> 2 then raise exception 'editor sees % chapters', n; end if;
  if (select count(*) from public.books where id = book) <> 1 then raise exception 'editor cannot see book'; end if;
  update public.chapters set title = 'Правка редактора', user_id = e where id = ch;
  select user_id into usr from public.chapters where id = ch;
  if usr <> o then raise exception 'user_id changed by editor update'; end if;
  insert into public.chapters (book_id, user_id, title) values (book, e, 'Глава редактора');
  -- подмена автора при вставке: триггер set_user_id ставит вызывающего
  insert into public.chapters (book_id, user_id, title) values (book, o, 'spoof') returning id into spoof;
  select user_id into usr from public.chapters where id = spoof;
  if usr <> e then raise exception 'editor inserted row on behalf of owner'; end if;
  delete from public.chapters where id = spoof;
  insert into public.chapter_versions (chapter_id, user_id, content, trigger) values (ch, e, 'v1', 'manual') returning id into ver;
  perform public.reorder_chapters(jsonb_build_array(
    jsonb_build_object('id', ch, 'position', 5), jsonb_build_object('id', ch2, 'position', 6)));

  -- редактор не владелец: книгу менять и удалять нельзя, приглашать нельзя
  update public.books set title = 'Взлом' where id = book;
  delete from public.books where id = book;
  perform pg_temp.act(o);
  if (select title from public.books where id = book) <> 'Книга' then raise exception 'editor changed book or deleted it'; end if;
  perform pg_temp.act(e);
  if not pg_temp.fails(format($q$ select public.create_book_invitation(%L, null, 'viewer') $q$, book)) then
    raise exception 'editor created invitation';
  end if;
  if not pg_temp.fails(format($q$ select * from public.list_book_collaborators(%L) $q$, book)) then
    raise exception 'editor listed collaborators';
  end if;

  -- лимит Free считается по владельцу: 1 герой уже есть, лимит 3
  insert into public.characters (book_id, user_id, name) values (book, e, 'Второй');
  insert into public.characters (book_id, user_id, name) values (book, e, 'Третий');
  if not pg_temp.fails(format($q$ insert into public.characters (book_id, user_id, name) values (%L, %L, 'Четвёртый') $q$, book, e)) then
    raise exception 'free limit not enforced for editor on free owner book';
  end if;
  reset role;
  update public.profiles set plan = 'pro', plan_expires_at = now() + interval '30 days' where user_id = o;
  perform pg_temp.act(e);
  insert into public.characters (book_id, user_id, name) values (book, e, 'Четвёртый');

  -- читатель: читает, не пишет
  perform pg_temp.act(v);
  select count(*) into n from public.chapters where book_id = book;
  if n <> 3 then raise exception 'viewer sees % chapters', n; end if;
  if (select count(*) from public.chapter_versions where chapter_id = ch) <> 1 then raise exception 'viewer cannot see versions'; end if;
  if not pg_temp.fails(format($q$ insert into public.chapters (book_id, user_id, title) values (%L, %L, 'x') $q$, book, v)) then
    raise exception 'viewer inserted chapter';
  end if;
  update public.chapters set title = 'Взлом читателя' where id = ch2;
  delete from public.chapters where id = ch2;
  if not pg_temp.fails(format($q$ select public.reorder_chapters(jsonb_build_array(jsonb_build_object('id', %L, 'position', 1))) $q$, ch)) then
    raise exception 'viewer reordered chapters';
  end if;
  perform pg_temp.act(o);
  if (select title from public.chapters where id = ch2) <> 'Глава 2' then raise exception 'viewer changed or deleted chapter'; end if;

  -- посторонний по-прежнему ничего не видит
  perform pg_temp.act(s);
  if (select count(*) from public.chapters where book_id = book) <> 0
     or (select count(*) from public.books where id = book) <> 0
     or (select count(*) from public.chapter_versions where chapter_id = ch) <> 0 then
    raise exception 'stranger sees book content';
  end if;
  if not pg_temp.fails(format($q$ select public.reorder_chapters(jsonb_build_array(jsonb_build_object('id', %L, 'position', 1))) $q$, ch)) then
    raise exception 'stranger reordered chapters';
  end if;

  -- владелец видит соавторов и может убрать редактора; тот теряет доступ
  perform pg_temp.act(o);
  select count(*) into n from public.list_book_collaborators(book) where kind = 'member';
  if n <> 2 then raise exception 'owner sees % members', n; end if;
  perform public.remove_book_collaborator(book, e);
  perform pg_temp.act(e);
  if (select count(*) from public.chapters where book_id = book) <> 0 then raise exception 'removed editor still sees chapters'; end if;
  -- читатель может выйти сам
  perform pg_temp.act(v);
  perform public.remove_book_collaborator(book, v);
  perform pg_temp.act(o);
  select count(*) into n from public.list_book_collaborators(book) where kind = 'member';
  if n <> 0 then raise exception 'members left: %', n; end if;

  -- лимит: 3 соавтора и ожидающих приглашения на книгу
  perform public.create_book_invitation(book, 'lim1@example.test', 'editor');
  perform public.create_book_invitation(book, 'lim2@example.test', 'editor');
  perform public.create_book_invitation(book, 'lim3@example.test', 'editor');
  if not pg_temp.fails(format($q$ select public.create_book_invitation(%L, 'lim4@example.test', 'editor') $q$, book)) then
    raise exception 'collaborator limit not enforced';
  end if;
end $$;

rollback;
