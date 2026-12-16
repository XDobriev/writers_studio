-- Проверка 20261211180000_book_storage_cleanup.sql (T-35).
-- Запускать в изолированном окружении (npm run db:replay).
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

create or replace function pg_temp.fails_rls(p_sql text) returns boolean
language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when insufficient_privilege then
  return true;
end $$;

do $$
declare
  o         uuid := gen_random_uuid(); -- владелец
  e_act     uuid := gen_random_uuid(); -- активный редактор
  e_rem     uuid := gen_random_uuid(); -- редактор, которого уберут до удаления книги
  v         uuid := gen_random_uuid(); -- читатель
  s         uuid := gen_random_uuid(); -- посторонний
  o2        uuid := gen_random_uuid(); -- владелец чужой книги
  o_del     uuid := gen_random_uuid(); -- аккаунт, который удалим целиком

  book_main    uuid;
  book_seq     uuid;
  book_other   uuid;
  book_foreign uuid;
  book_del     uuid;
  ch_seq       uuid;

  c_own    uuid;
  c_ed     uuid;
  c_rem    uuid;
  c_shared uuid;

  tok_act text;
  tok_rem text;
  tok_v   text;

  p_ch_own     text;
  p_ch_ed      text;
  p_ch_rem     text;
  p_ch_sh_ch   text;
  p_ch_sh_dr   text;
  p_ch_sh_ver  text;
  p_ch_foreign text;
  p_map_shared text;
  p_map_free   text;
  p_av_own     text;
  p_av_ed      text;
  p_av_rem     text;
  p_av_shared  text;
  p_cov_free   text;
  p_cov_shared text;

  n int;
  r record;
  listed text[];
  expected text[];
begin
  insert into auth.users (id, email) values
    (o,     'o-'     || o     || '@example.test'),
    (e_act, 'eact-'  || e_act || '@example.test'),
    (e_rem, 'erem-'  || e_rem || '@example.test'),
    (v,     'v-'     || v     || '@example.test'),
    (s,     's-'     || s     || '@example.test'),
    (o2,    'o2-'    || o2    || '@example.test'),
    (o_del, 'odel-'  || o_del || '@example.test');
  insert into public.profiles (user_id, plan, plan_expires_at) values
    (o,     'lifetime', null),
    (e_act, 'free',     null),
    (e_rem, 'free',     null),
    (v,     'free',     null),
    (s,     'free',     null),
    (o2,    'free',     null),
    (o_del, 'free',     null)
  on conflict (user_id) do update set plan = excluded.plan;

  -- Владелец создаёт основную книгу, продолжение и вторую свою книгу.
  perform pg_temp.act(o);
  p_cov_free := o::text || '/cover-free.webp';
  p_cov_shared := o::text || '/cover-shared.webp';
  insert into storage.objects (bucket_id, name, owner) values
    ('book-covers', p_cov_free, o),
    ('book-covers', p_cov_shared, o);

  insert into public.books (user_id, title, cover)
  values (o, 'Основная', 'https://x.test/storage/v1/object/public/book-covers/' || p_cov_free)
  returning id into book_main;

  insert into public.books (user_id, title, cover)
  values (o, 'Продолжение', 'https://x.test/storage/v1/object/public/book-covers/' || p_cov_shared)
  returning id into book_seq;

  insert into public.books (user_id, title, cover)
  values (o, 'Другая своя', 'https://x.test/storage/v1/object/public/book-covers/' || p_cov_shared)
  returning id into book_other;

  insert into public.characters (book_id, user_id, name) values (book_main, o, 'Герой владельца') returning id into c_own;
  insert into public.characters (book_id, user_id, name) values (book_main, o, 'Герой редактора') returning id into c_ed;
  insert into public.characters (book_id, user_id, name) values (book_main, o, 'Герой убранного') returning id into c_rem;
  insert into public.characters (book_id, user_id, name) values (book_main, o, 'Общий герой') returning id into c_shared;

  tok_act := public.create_book_invitation(book_main, null, 'editor');
  tok_rem := public.create_book_invitation(book_main, null, 'editor');
  tok_v   := public.create_book_invitation(book_main, null, 'viewer');

  perform pg_temp.act(e_act);
  perform public.accept_book_invitation(tok_act);
  perform pg_temp.act(e_rem);
  perform public.accept_book_invitation(tok_rem);
  perform pg_temp.act(v);
  perform public.accept_book_invitation(tok_v);

  -- Чужой владелец создаёт свою книгу и файл в ней.
  perform pg_temp.act(o2);
  insert into public.books (user_id, title) values (o2, 'Чужая книга') returning id into book_foreign;
  p_ch_foreign := o2::text || '/' || book_foreign::text || '/foreign.webp';
  insert into storage.objects (bucket_id, name, owner) values ('chapter-images', p_ch_foreign, o2);

  -- Пути файлов основной книги.
  p_ch_own    := o::text     || '/' || book_main::text || '/owner.webp';
  p_ch_ed     := e_act::text || '/' || book_main::text || '/active-ed.webp';
  p_ch_rem    := e_rem::text || '/' || book_main::text || '/removed-ed.webp';
  p_ch_sh_ch  := e_act::text || '/' || book_main::text || '/shared-ch.webp';
  p_ch_sh_dr  := e_rem::text || '/' || book_main::text || '/shared-draft.webp';
  p_ch_sh_ver := o::text     || '/' || book_main::text || '/shared-ver.webp';
  p_map_shared := o::text    || '/' || book_main::text  || '/background';
  p_map_free   := o::text    || '/' || book_other::text || '/background';
  p_av_own    := o::text     || '/' || c_own::text    || '.webp';
  p_av_ed     := e_act::text || '/' || c_ed::text     || '.webp';
  p_av_rem    := e_rem::text || '/' || c_rem::text    || '.webp';
  p_av_shared := e_act::text || '/' || c_shared::text || '.webp';

  -- Загрузка от имени владельца.
  perform pg_temp.act(o);
  insert into storage.objects (bucket_id, name, owner) values
    ('chapter-images',    p_ch_own,     o),
    ('chapter-images',    p_ch_sh_ver,  o),
    ('map-backgrounds',   p_map_shared, o),
    ('map-backgrounds',   p_map_free,   o),
    ('character-avatars', p_av_own,     o);

  -- Загрузка от имени активного редактора.
  perform pg_temp.act(e_act);
  insert into storage.objects (bucket_id, name, owner) values
    ('chapter-images',    p_ch_ed,     e_act),
    ('chapter-images',    p_ch_sh_ch,  e_act),
    ('character-avatars', p_av_ed,     e_act),
    ('character-avatars', p_av_shared, e_act);

  -- Загрузка от имени редактора, которого позже уберут.
  perform pg_temp.act(e_rem);
  insert into storage.objects (bucket_id, name, owner) values
    ('chapter-images',    p_ch_rem,   e_rem),
    ('chapter-images',    p_ch_sh_dr, e_rem),
    ('character-avatars', p_av_rem,   e_rem);

  -- Проверка ограничений на INSERT.
  perform pg_temp.act(s);
  if not pg_temp.fails(format(
    $q$ insert into storage.objects (bucket_id, name, owner) values ('chapter-images', %L, %L) $q$,
    s::text || '/' || book_main::text || '/intruder.webp', s
  )) then
    raise exception 'stranger uploaded into chapter-images for foreign book';
  end if;

  perform pg_temp.act(v);
  if not pg_temp.fails(format(
    $q$ insert into storage.objects (bucket_id, name, owner) values ('chapter-images', %L, %L) $q$,
    v::text || '/' || book_main::text || '/viewer.webp', v
  )) then
    raise exception 'viewer uploaded into chapter-images';
  end if;

  perform pg_temp.act(e_act);
  if not pg_temp.fails(format(
    $q$ insert into storage.objects (bucket_id, name, owner) values ('chapter-images', %L, %L) $q$,
    o::text || '/' || book_main::text || '/spoof.webp', e_act
  )) then
    raise exception 'editor uploaded into owner folder';
  end if;
  if not pg_temp.fails(format(
    $q$ insert into storage.objects (bucket_id, name, owner) values ('map-backgrounds', %L, %L) $q$,
    e_act::text || '/' || book_main::text || '/background', e_act
  )) then
    raise exception 'editor uploaded map background';
  end if;

  -- Продолжение ссылается на часть файлов основной книги (глава, свободная сцена,
  -- версия главы, фон карты, портрет персонажа).
  perform pg_temp.act(o);
  update public.books
     set map_bg_url = 'https://x.test/storage/v1/object/public/map-backgrounds/' || p_map_shared || '?t=1'
   where id = book_seq;
  insert into public.chapters (book_id, user_id, title, content)
  values (book_seq, o, 'Глава копии',
    '<p><img src="https://x.test/storage/v1/object/public/chapter-images/' || p_ch_sh_ch || '"></p>')
  returning id into ch_seq;
  insert into public.draft_scenes (book_id, user_id, title, content)
  values (book_seq, o, 'Сцена копии',
    '<p><img src="https://x.test/storage/v1/object/public/chapter-images/' || p_ch_sh_dr || '"></p>');
  insert into public.chapter_versions (chapter_id, user_id, content, trigger)
  values (ch_seq, o,
    '<p><img src="https://x.test/storage/v1/object/public/chapter-images/' || p_ch_sh_ver || '"></p>',
    'manual');
  insert into public.characters (book_id, user_id, name, avatar_url)
  values (book_seq, o, 'Скопированный герой',
    'https://x.test/storage/v1/object/public/character-avatars/' || p_av_shared || '?t=9');

  -- Убираем второго соавтора ДО удаления книги.
  perform public.remove_book_collaborator(book_main, e_rem);

  -- Убранный соавтор больше не может ни загружать, ни видеть, ни удалять даже свои файлы этой книги.
  perform pg_temp.act(e_rem);
  if not pg_temp.fails(format(
    $q$ insert into storage.objects (bucket_id, name, owner) values ('chapter-images', %L, %L) $q$,
    e_rem::text || '/' || book_main::text || '/after-removal.webp', e_rem
  )) then
    raise exception 'removed collaborator uploaded into chapter-images';
  end if;

  -- Разрешаем SQL DELETE в текущей транзакции так же, как это делает Supabase Storage API,
  -- чтобы протестировать именно RLS-политики на storage.objects.
  perform set_config('storage.allow_delete_query', 'true', true);

  -- 1) Убранный соавтор не может удалить даже загруженные им самим файлы книги.
  perform pg_temp.act(e_rem);
  delete from storage.objects where bucket_id = 'chapter-images' and name in (p_ch_rem, p_ch_own, p_ch_ed);
  delete from storage.objects where bucket_id = 'character-avatars' and name in (p_av_rem, p_av_own);
  delete from storage.objects where bucket_id = 'map-backgrounds' and name in (p_map_shared, p_map_free);

  -- 2) Посторонний не может удалить файлы книги (включая обложки).
  perform pg_temp.act(s);
  delete from storage.objects where bucket_id = 'chapter-images' and name in (p_ch_own, p_ch_ed, p_ch_rem);
  delete from storage.objects where bucket_id = 'character-avatars' and name in (p_av_own, p_av_ed, p_av_rem);
  delete from storage.objects where bucket_id = 'map-backgrounds' and name in (p_map_shared, p_map_free);
  delete from storage.objects where bucket_id = 'book-covers' and name in (p_cov_free, p_cov_shared);

  -- 3) Читатель и даже активный редактор не могут удалять файлы чужой книги.
  perform pg_temp.act(v);
  delete from storage.objects where bucket_id = 'chapter-images' and name in (p_ch_own, p_ch_ed);
  perform pg_temp.act(e_act);
  delete from storage.objects where bucket_id = 'chapter-images' and name in (p_ch_own, p_ch_ed, p_ch_rem);
  delete from storage.objects where bucket_id = 'character-avatars' and name in (p_av_own, p_av_ed);
  delete from storage.objects where bucket_id = 'map-backgrounds' and name in (p_map_shared, p_map_free);
  delete from storage.objects where bucket_id = 'book-covers' and name in (p_cov_free, p_cov_shared);

  -- 4) Владелец другой книги не может удалить файлы чужой книги, и владелец o не может удалить чужую книгу o2.
  perform pg_temp.act(o2);
  delete from storage.objects where bucket_id = 'chapter-images' and name in (p_ch_own, p_ch_ed, p_ch_rem);
  delete from storage.objects where bucket_id = 'map-backgrounds' and name in (p_map_shared, p_map_free);
  delete from storage.objects where bucket_id = 'book-covers' and name in (p_cov_free, p_cov_shared);
  perform pg_temp.act(o);
  delete from storage.objects where bucket_id = 'chapter-images' and name = p_ch_foreign;

  -- 5) Даже владелец o не может удалить файлы, на которые ссылается book_seq.
  delete from storage.objects where bucket_id = 'chapter-images' and name in (p_ch_sh_ch, p_ch_sh_dr, p_ch_sh_ver);
  delete from storage.objects where bucket_id = 'map-backgrounds' and name = p_map_shared;
  delete from storage.objects where bucket_id = 'character-avatars' and name = p_av_shared;
  delete from storage.objects where bucket_id = 'book-covers' and name = p_cov_shared;

  -- 6) Проверка UPDATE (upsert и storage.move) для character-avatars, map-backgrounds, book-covers.
  -- Позитивные in-place upsert (UPDATE и INSERT ... ON CONFLICT DO UPDATE) незащищённых файлов проходят,
  -- а любое переименование (storage.move = UPDATE name), включая попытку активного редактора
  -- перенести свой незащищённый аватар в собственную книгу и удалить его там, отклоняется RLS.
  declare
    b_ed_own uuid;
    c_ed_own uuid;
  begin
    perform pg_temp.act(e_act);
    insert into public.books (user_id, title) values (e_act, 'Своя книга редактора') returning id into b_ed_own;
    insert into public.characters (book_id, user_id, name) values (b_ed_own, e_act, 'Свой герой редактора') returning id into c_ed_own;

    update storage.objects set metadata = metadata where bucket_id = 'character-avatars' and name = p_av_ed;
    get diagnostics n = row_count;
    if n <> 1 then
      raise exception 'active editor cannot upsert own unreferenced character avatar';
    end if;
    insert into storage.objects (bucket_id, name, owner, metadata)
    values ('character-avatars', p_av_ed, e_act, '{"upsert":true}'::jsonb)
    on conflict (bucket_id, name) do update set metadata = excluded.metadata;
    get diagnostics n = row_count;
    if n <> 1 then
      raise exception 'active editor cannot ON CONFLICT upsert own unreferenced character avatar';
    end if;
    if not pg_temp.fails(format(
      $q$ update storage.objects set name = %L where bucket_id = 'character-avatars' and name = %L $q$,
      e_act::text || '/' || c_ed_own::text || '.webp', p_av_ed
    )) then
      raise exception 'active editor moved unreferenced character avatar into own book';
    end if;
    if not pg_temp.fails_rls(format(
      $q$ update storage.objects set bucket_id = 'avatars', name = %L where bucket_id = 'character-avatars' and name = %L $q$,
      e_act::text || '/escape.webp', p_av_ed
    )) then
      raise exception 'active editor moved character avatar cross-bucket into avatars';
    end if;
    if not pg_temp.fails_rls(format(
      $q$ update storage.objects set id = gen_random_uuid() where bucket_id = 'character-avatars' and name = %L $q$,
      p_av_ed
    )) then
      raise exception 'active editor changed storage.objects.id on character avatar';
    end if;

    delete from public.books where id = b_ed_own;
  end;

  perform pg_temp.act(o);
  update storage.objects set metadata = metadata where bucket_id = 'character-avatars' and name = p_av_own;
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'owner cannot upsert own unreferenced character avatar';
  end if;

  update storage.objects set metadata = metadata where bucket_id = 'map-backgrounds' and name = p_map_free;
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'owner cannot upsert own unreferenced map background';
  end if;
  insert into storage.objects (bucket_id, name, owner, metadata)
  values ('map-backgrounds', p_map_free, o, '{"upsert":true}'::jsonb)
  on conflict (bucket_id, name) do update set metadata = excluded.metadata;
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'owner cannot ON CONFLICT upsert own unreferenced map background';
  end if;
  if not pg_temp.fails(format(
    $q$ update storage.objects set name = %L where bucket_id = 'map-backgrounds' and name = %L $q$,
    o::text || '/' || book_other::text || '/renamed-bg', p_map_free
  )) then
    raise exception 'owner renamed map background via UPDATE';
  end if;
  if not pg_temp.fails_rls(format(
    $q$ update storage.objects set bucket_id = 'avatars', name = %L where bucket_id = 'map-backgrounds' and name = %L $q$,
    o::text || '/escape-map.webp', p_map_free
  )) then
    raise exception 'owner moved map background cross-bucket into avatars';
  end if;
  if not pg_temp.fails_rls(format(
    $q$ update storage.objects set id = gen_random_uuid() where bucket_id = 'map-backgrounds' and name = %L $q$,
    p_map_free
  )) then
    raise exception 'owner changed storage.objects.id on map background';
  end if;

  -- Бакет avatars: AS RESTRICTIVE не ломает INSERT ... ON CONFLICT DO UPDATE (новый файл и перезапись),
  -- как это делает uploadAvatar в src/lib/profiles.ts, но запрещает переименование и смену id.
  declare
    p_prof_av text := o::text || '/profile-avatar.webp';
    v_meta    jsonb;
  begin
    insert into storage.objects (bucket_id, name, owner, metadata)
    values ('avatars', p_prof_av, o, '{"rev":1}'::jsonb)
    on conflict (bucket_id, name) do update set metadata = excluded.metadata;
    get diagnostics n = row_count;
    if n <> 1 then
      raise exception 'owner cannot insert new profile avatar via ON CONFLICT';
    end if;

    insert into storage.objects (bucket_id, name, owner, metadata)
    values ('avatars', p_prof_av, o, '{"rev":2}'::jsonb)
    on conflict (bucket_id, name) do update set metadata = excluded.metadata;
    get diagnostics n = row_count;
    if n <> 1 then
      raise exception 'owner cannot overwrite profile avatar via ON CONFLICT DO UPDATE';
    end if;

    select metadata into v_meta from storage.objects where bucket_id = 'avatars' and name = p_prof_av;
    if v_meta->>'rev' is distinct from '2' then
      raise exception 'profile avatar ON CONFLICT DO UPDATE did not update metadata: %', v_meta;
    end if;

    if not pg_temp.fails_rls(format(
      $q$ update storage.objects set name = %L where bucket_id = 'avatars' and name = %L $q$,
      o::text || '/profile-avatar-renamed.webp', p_prof_av
    )) then
      raise exception 'owner renamed profile avatar via UPDATE';
    end if;
    if not pg_temp.fails_rls(format(
      $q$ update storage.objects set id = gen_random_uuid() where bucket_id = 'avatars' and name = %L $q$,
      p_prof_av
    )) then
      raise exception 'owner changed storage.objects.id on profile avatar';
    end if;

    delete from storage.objects where bucket_id = 'avatars' and name = p_prof_av;
  end;

  -- Неиспользуемую обложку владелец может обновить in-place, но не может перенести (даже в свою папку).
  declare
    p_cov_unused text := o::text || '/cover-unused.webp';
  begin
    insert into storage.objects (bucket_id, name, owner) values ('book-covers', p_cov_unused, o);
    update storage.objects set metadata = metadata where bucket_id = 'book-covers' and name = p_cov_unused;
    get diagnostics n = row_count;
    if n <> 1 then
      raise exception 'owner cannot upsert unreferenced book cover';
    end if;
    insert into storage.objects (bucket_id, name, owner, metadata)
    values ('book-covers', p_cov_unused, o, '{"upsert":true}'::jsonb)
    on conflict (bucket_id, name) do update set metadata = excluded.metadata;
    get diagnostics n = row_count;
    if n <> 1 then
      raise exception 'owner cannot ON CONFLICT upsert unreferenced book cover';
    end if;
    if not pg_temp.fails(format(
      $q$ update storage.objects set name = %L where bucket_id = 'book-covers' and name = %L $q$,
      o::text || '/cover-renamed.webp', p_cov_unused
    )) then
      raise exception 'owner renamed book cover via UPDATE';
    end if;
    if not pg_temp.fails(format(
      $q$ update storage.objects set name = %L where bucket_id = 'book-covers' and name = %L $q$,
      o::text || '/../escape.webp', p_cov_unused
    )) then
      raise exception 'owner moved book cover to path traversal target';
    end if;
    if not pg_temp.fails(format(
      $q$ update storage.objects set name = %L where bucket_id = 'book-covers' and name = %L $q$,
      o2::text || '/stolen.webp', p_cov_unused
    )) then
      raise exception 'owner moved book cover into foreign folder';
    end if;
    delete from storage.objects where bucket_id = 'book-covers' and name = p_cov_unused;
  end;

  -- Негативные upsert и move для защищённых и чужих файлов: 0 строк обновлено.
  perform pg_temp.act(e_act);
  update storage.objects set metadata = metadata where bucket_id = 'character-avatars' and name = p_av_shared;
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'active editor upserted shared character avatar';
  end if;
  update storage.objects set name = e_act::text || '/' || c_ed::text || '.jpg'
   where bucket_id = 'character-avatars' and name = p_av_shared;
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'active editor moved shared character avatar';
  end if;
  update storage.objects set metadata = metadata where bucket_id = 'map-backgrounds' and name in (p_map_free, p_map_shared);
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'active editor updated map background';
  end if;

  perform pg_temp.act(e_rem);
  update storage.objects set metadata = metadata where bucket_id = 'character-avatars' and name = p_av_rem;
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'removed collaborator updated character avatar';
  end if;

  perform pg_temp.act(o);
  update storage.objects set metadata = metadata where bucket_id = 'map-backgrounds' and name = p_map_shared;
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'owner upserted shared map background';
  end if;
  update storage.objects set name = o::text || '/' || book_other::text || '/moved-bg'
   where bucket_id = 'map-backgrounds' and name = p_map_shared;
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'owner moved shared map background';
  end if;
  update storage.objects set metadata = metadata where bucket_id = 'book-covers' and name in (p_cov_shared, p_cov_free);
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'owner upserted referenced book cover';
  end if;
  update storage.objects set name = o::text || '/moved-cover.webp'
   where bucket_id = 'book-covers' and name in (p_cov_shared, p_cov_free);
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'owner moved referenced book cover';
  end if;

  -- Проверяем под ролью суперпользователя, что ни один файл не пропал и не переименовался.
  reset role;
  select count(*) into n from storage.objects
   where (bucket_id = 'chapter-images' and name in (p_ch_own, p_ch_ed, p_ch_rem, p_ch_sh_ch, p_ch_sh_dr, p_ch_sh_ver, p_ch_foreign))
      or (bucket_id = 'map-backgrounds' and name in (p_map_shared, p_map_free))
      or (bucket_id = 'character-avatars' and name in (p_av_own, p_av_ed, p_av_rem, p_av_shared))
      or (bucket_id = 'book-covers' and name in (p_cov_free, p_cov_shared));
  if n <> 15 then
    raise exception 'unauthorized delete or move succeeded: expected 15 objects, found %', n;
  end if;

  -- Прямой доступ к private.book_storage_cleanup и внутренним helper-функциям закрыт.
  perform pg_temp.act(o);
  if not pg_temp.fails('select 1 from private.book_storage_cleanup') then
    raise exception 'authenticated can read private.book_storage_cleanup';
  end if;
  if not pg_temp.fails(format($q$ select private.is_storage_object_referenced('chapter-images', %L, null) $q$, p_ch_own)) then
    raise exception 'authenticated can call private.is_storage_object_referenced';
  end if;
  if not pg_temp.fails($q$ select private.url_decode('a%20b') $q$) then
    raise exception 'authenticated can call private.url_decode';
  end if;
  if not pg_temp.fails(format($q$ select private.html_references_chapter_image('', %L) $q$, p_ch_own)) then
    raise exception 'authenticated can call private.html_references_chapter_image';
  end if;

  -- Path traversal и пустые сегменты пути отклоняются на INSERT.
  if not pg_temp.fails(format(
    $q$ insert into storage.objects (bucket_id, name, owner) values ('chapter-images', %L, %L) $q$,
    o::text || '/' || book_main::text || '/../escape.webp', o
  )) then
    raise exception 'path traversal accepted in chapter-images';
  end if;
  if not pg_temp.fails(format(
    $q$ insert into storage.objects (bucket_id, name, owner) values ('chapter-images', %L, %L) $q$,
    o::text || '/' || book_main::text || '//double.webp', o
  )) then
    raise exception 'empty segment accepted in chapter-images';
  end if;

  -- ============================================================
  -- Удаляем основную книгу от имени владельца.
  -- ============================================================
  perform pg_temp.act(o);
  delete from public.books where id = book_main;

  -- Посторонний, убранный и бывший активный соавтор, а также o2 получают пустой список очистки
  -- и не могут удалить поставленные в очередь файлы.
  perform pg_temp.act(s);
  if exists (select 1 from public.list_book_storage_cleanup(book_main)) then
    raise exception 'stranger sees cleanup queue';
  end if;
  delete from storage.objects where bucket_id = 'chapter-images' and name in (p_ch_own, p_ch_ed, p_ch_rem);

  perform pg_temp.act(e_rem);
  if exists (select 1 from public.list_book_storage_cleanup(book_main)) then
    raise exception 'removed collaborator sees cleanup queue';
  end if;
  delete from storage.objects where bucket_id = 'chapter-images' and name in (p_ch_own, p_ch_ed, p_ch_rem);
  delete from storage.objects where bucket_id = 'character-avatars' and name = p_av_rem;

  perform pg_temp.act(e_act);
  if exists (select 1 from public.list_book_storage_cleanup(book_main)) then
    raise exception 'former active collaborator sees cleanup queue';
  end if;
  delete from storage.objects where bucket_id = 'chapter-images' and name in (p_ch_own, p_ch_ed, p_ch_rem);
  delete from storage.objects where bucket_id = 'character-avatars' and name = p_av_ed;

  perform pg_temp.act(o2);
  if exists (select 1 from public.list_book_storage_cleanup(book_main)) then
    raise exception 'other owner sees cleanup queue';
  end if;
  delete from storage.objects where bucket_id = 'chapter-images' and name in (p_ch_own, p_ch_ed, p_ch_rem);

  -- Атака через переиспользование UUID удалённой книги и персонажей после удаления book_main:
  -- бывший соавтор создаёт книгу с id = book_main и персонажей с id = c_ed / c_shared,
  -- но не может получить доступ к файлам в очереди o, подменить/перенести/удалить p_av_shared,
  -- прочитать чужой map-background p_map_shared или перехватить owner_id в очереди очистки.
  declare
    c_evil_dst uuid;
  begin
    perform pg_temp.act(e_act);
    insert into public.books (id, user_id, title) values (book_main, e_act, 'Подмена UUID');
    insert into public.characters (id, book_id, user_id, name) values (c_ed, book_main, e_act, 'Подмена c_ed');
    insert into public.characters (id, book_id, user_id, name) values (c_shared, book_main, e_act, 'Подмена c_shared');
    insert into public.characters (book_id, user_id, name) values (book_main, e_act, 'Цель move') returning id into c_evil_dst;

    -- Файлы из очереди o (p_ch_ed, p_av_ed) полностью закрыты для e_act.
    if exists (select 1 from storage.objects where bucket_id = 'chapter-images' and name = p_ch_ed) then
      raise exception 'UUID reuse granted SELECT on queued chapter image';
    end if;
    if private.can_insert_chapter_image(p_ch_ed) then
      raise exception 'UUID reuse granted INSERT on queued chapter image';
    end if;
    if exists (select 1 from storage.objects where bucket_id = 'character-avatars' and name = p_av_ed) then
      raise exception 'UUID reuse granted SELECT on queued character avatar';
    end if;
    if private.can_insert_character_avatar(p_av_ed) then
      raise exception 'UUID reuse granted INSERT on queued character avatar';
    end if;
    if exists (select 1 from storage.objects where bucket_id = 'map-backgrounds' and name = p_map_shared) then
      raise exception 'UUID reuse granted SELECT on foreign map background';
    end if;
    update storage.objects set metadata = metadata where bucket_id = 'character-avatars' and name = p_av_ed;
    get diagnostics n = row_count;
    if n <> 0 then
      raise exception 'UUID reuse allowed UPDATE on queued character avatar';
    end if;
    delete from storage.objects where bucket_id = 'character-avatars' and name = p_av_ed;
    delete from storage.objects where bucket_id = 'chapter-images' and name = p_ch_ed;

    -- Защищённые общие файлы (p_av_shared, p_ch_sh_ch, p_ch_sh_ver, p_ch_sh_dr, p_map_shared)
    -- также полностью закрыты (SELECT/INSERT/UPDATE/DELETE) благодаря pending_delete = false.
    if exists (select 1 from storage.objects where bucket_id = 'chapter-images' and name in (p_ch_sh_ch, p_ch_sh_ver, p_ch_sh_dr)) then
      raise exception 'UUID reuse granted SELECT on retained shared chapter image to former editor';
    end if;
    if exists (select 1 from storage.objects where bucket_id = 'character-avatars' and name = p_av_shared) then
      raise exception 'UUID reuse granted SELECT on retained shared character avatar to former editor';
    end if;
    update storage.objects set metadata = metadata where bucket_id = 'character-avatars' and name = p_av_shared;
    get diagnostics n = row_count;
    if n <> 0 then
      raise exception 'UUID reuse allowed upsert on shared character avatar';
    end if;
    update storage.objects set name = e_act::text || '/' || c_evil_dst::text || '.webp'
     where bucket_id = 'character-avatars' and name = p_av_shared;
    get diagnostics n = row_count;
    if n <> 0 then
      raise exception 'UUID reuse allowed move on shared character avatar';
    end if;
    delete from storage.objects where bucket_id = 'character-avatars' and name = p_av_shared;
    delete from storage.objects where bucket_id = 'chapter-images' and name in (p_ch_sh_ch, p_ch_sh_ver, p_ch_sh_dr);
    delete from storage.objects where bucket_id = 'map-backgrounds' and name = p_map_shared;

    -- Удаление книги-подделки не перехватывает owner_id в private.book_storage_cleanup.
    delete from public.books where id = book_main;
    if exists (select 1 from public.list_book_storage_cleanup(book_main)) then
      raise exception 'UUID reuse hijacked book_storage_cleanup owner_id';
    end if;

    -- Аналогичная атака от имени постороннего s: переиспользование UUID book_main / c_shared
    -- не открывает SELECT/DELETE даже на общие файлы владельца o.
    perform pg_temp.act(s);
    insert into public.books (id, user_id, title) values (book_main, s, 'Подмена от постороннего');
    insert into public.characters (id, book_id, user_id, name) values (c_shared, book_main, s, 'Подмена героя от s');
    if exists (select 1 from storage.objects where bucket_id = 'chapter-images' and name in (p_ch_sh_ver, p_ch_sh_ch, p_ch_sh_dr)) then
      raise exception 'stranger UUID reuse granted SELECT on retained shared chapter image';
    end if;
    if exists (select 1 from storage.objects where bucket_id = 'character-avatars' and name = p_av_shared) then
      raise exception 'stranger UUID reuse granted SELECT on retained shared character avatar';
    end if;
    delete from public.books where id = book_main;
  end;

  -- Владелец получает ровно 7 неиспользуемых файлов книги (включая файлы активного и убранного соавторов)
  -- и НЕ получает ни одного файла, на который ссылается book_seq.
  perform pg_temp.act(o);
  select array_agg(bucket_id || ':' || object_name order by bucket_id, object_name)
    into listed
    from public.list_book_storage_cleanup(book_main);

  expected := array[
    'book-covers:'       || p_cov_free,
    'chapter-images:'    || p_ch_own,
    'chapter-images:'    || p_ch_ed,
    'chapter-images:'    || p_ch_rem,
    'character-avatars:' || p_av_own,
    'character-avatars:' || p_av_ed,
    'character-avatars:' || p_av_rem
  ];
  select array_agg(x order by x) into expected from unnest(expected) as x;

  if listed is distinct from expected then
    raise exception 'unexpected cleanup list: got %, expected %', listed, expected;
  end if;

  -- Даже после удаления book_main владелец НЕ может удалить файлы, используемые в book_seq.
  delete from storage.objects where bucket_id = 'chapter-images' and name in (p_ch_sh_ch, p_ch_sh_dr, p_ch_sh_ver);
  delete from storage.objects where bucket_id = 'map-backgrounds' and name = p_map_shared;
  delete from storage.objects where bucket_id = 'character-avatars' and name = p_av_shared;

  -- Владелец удаляет каждый файл из списка очистки (и проверяет SELECT + DELETE через RLS).
  for r in select bucket_id, object_name from public.list_book_storage_cleanup(book_main) loop
    if not exists (
      select 1 from storage.objects o_obj
       where o_obj.bucket_id = r.bucket_id and o_obj.name = r.object_name
    ) then
      raise exception 'owner cannot SELECT queued object %/%', r.bucket_id, r.object_name;
    end if;
    delete from storage.objects
     where bucket_id = r.bucket_id and name = r.object_name;
    perform public.ack_book_storage_cleanup(book_main, r.bucket_id, array[r.object_name]);
  end loop;

  if exists (select 1 from public.list_book_storage_cleanup(book_main)) then
    raise exception 'cleanup list not empty after deletion';
  end if;

  -- Проверяем в storage.objects: все 7 удалены, 5 используемых продолжением + 1 чужой + 2 от book_other на месте.
  reset role;
  if exists (
    select 1 from storage.objects
     where (bucket_id = 'chapter-images'    and name in (p_ch_own, p_ch_ed, p_ch_rem))
        or (bucket_id = 'character-avatars' and name in (p_av_own, p_av_ed, p_av_rem))
        or (bucket_id = 'book-covers'       and name = p_cov_free)
  ) then
    raise exception 'some unreferenced files of deleted book survived in storage.objects';
  end if;

  select count(*) into n from storage.objects
   where (bucket_id = 'chapter-images'    and name in (p_ch_sh_ch, p_ch_sh_dr, p_ch_sh_ver, p_ch_foreign))
      or (bucket_id = 'map-backgrounds'   and name in (p_map_shared, p_map_free))
      or (bucket_id = 'character-avatars' and name = p_av_shared)
      or (bucket_id = 'book-covers'       and name = p_cov_shared);
  if n <> 8 then
    raise exception 'referenced or foreign files were lost: expected 8, found %', n;
  end if;

  if exists (select 1 from private.book_storage_cleanup where book_id = book_main and pending_delete) then
    raise exception 'acknowledged cleanup rows remained in private.book_storage_cleanup';
  end if;
  select count(*) into n
    from private.book_storage_cleanup
   where book_id = book_main and owner_id = o and not pending_delete;
  if n <> 5 then
    raise exception 'expected 5 retained ownership locks for shared files of book_main, found %', n;
  end if;

  -- После удаления book_main владелец по-прежнему может SELECT унаследованные book_seq
  -- фон карты и портрет героя (для копирования в следующее продолжение), а бывший редактор — нет.
  perform pg_temp.act(o);
  if not exists (select 1 from storage.objects where bucket_id = 'map-backgrounds' and name = p_map_shared) then
    raise exception 'owner lost SELECT on inherited map background';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'character-avatars' and name = p_av_shared) then
    raise exception 'owner lost SELECT on inherited character avatar';
  end if;
  perform pg_temp.act(e_act);
  if exists (select 1 from storage.objects where bucket_id = 'character-avatars' and name = p_av_shared) then
    raise exception 'former editor still has SELECT on inherited character avatar';
  end if;

  -- ============================================================
  -- Удаляем book_other: свободный фон карты удаляется, общая обложка сохраняется.
  -- ============================================================
  perform pg_temp.act(o);
  delete from public.books where id = book_other;

  select array_agg(bucket_id || ':' || object_name order by bucket_id, object_name)
    into listed
    from public.list_book_storage_cleanup(book_other);
  if listed is distinct from array['map-backgrounds:' || p_map_free] then
    raise exception 'unexpected cleanup list for book_other: %', listed;
  end if;

  delete from storage.objects where bucket_id = 'map-backgrounds' and name = p_map_free;
  perform public.ack_book_storage_cleanup(book_other, 'map-backgrounds', array[p_map_free]);

  reset role;
  if exists (select 1 from storage.objects where bucket_id = 'map-backgrounds' and name = p_map_free) then
    raise exception 'unreferenced map background survived';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'book-covers' and name = p_cov_shared) then
    raise exception 'shared book cover was deleted';
  end if;

  -- Проверяем, что когда удаляется последняя книга с общей обложкой (book_seq),
  -- lock-запись p_cov_shared (pending_delete = false) переключается на pending_delete = true
  -- и возвращается list_book_storage_cleanup(book_seq).
  declare
    b_cov_last uuid;
    p_cov_last text := o::text || '/cover-last.webp';
  begin
    perform pg_temp.act(o);
    insert into storage.objects (bucket_id, name, owner) values ('book-covers', p_cov_last, o);
    insert into public.books (user_id, title, cover)
    values (o, 'CovA', 'https://x.test/storage/v1/object/public/book-covers/' || p_cov_last)
    returning id into b_cov_last;
    declare
      b_cov_b uuid;
    begin
      insert into public.books (user_id, title, cover)
      values (o, 'CovB', 'https://x.test/storage/v1/object/public/book-covers/' || p_cov_last)
      returning id into b_cov_b;
      delete from public.books where id = b_cov_last;
      if exists (select 1 from public.list_book_storage_cleanup(b_cov_last)) then
        raise exception 'shared cover queued for delete while CovB still uses it';
      end if;
      delete from public.books where id = b_cov_b;
      select array_agg(bucket_id || ':' || object_name) into listed from public.list_book_storage_cleanup(b_cov_b);
      if listed is distinct from array['book-covers:' || p_cov_last] then
        raise exception 'retained cover did not transition to pending_delete on last book deletion: %', listed;
      end if;
      delete from storage.objects where bucket_id = 'book-covers' and name = p_cov_last;
      perform public.ack_book_storage_cleanup(b_cov_b, 'book-covers', array[p_cov_last]);
    end;
  end;

  -- Hash expression-индексы не падают на несжимаемом URL > 2704 байт (в отличие от B-tree).
  declare
    big_path text;
    b_big    uuid;
  begin
    reset role;
    select string_agg(md5(g::text), '') into big_path from generate_series(1, 100) g;
    perform pg_temp.act(o);
    insert into public.books (user_id, title, cover, map_bg_url)
    values (
      o,
      'LongUrlBook',
      'https://x.test/storage/v1/object/public/book-covers/' || big_path,
      'https://x.test/storage/v1/object/public/map-backgrounds/' || big_path
    )
    returning id into b_big;
    insert into public.characters (book_id, user_id, name, avatar_url)
    values (b_big, o, 'LongUrlChar', 'https://x.test/storage/v1/object/public/character-avatars/' || big_path);
    delete from public.books where id = b_big;
  end;

  -- ============================================================
  -- Краевые случаи: percent-encoding, префиксные коллизии, битый %XX,
  -- курсорная пагинация и повторная постановка обложки в очередь.
  -- ============================================================
  declare
    b_edge1   uuid;
    b_edge2   uuid;
    b_re1     uuid;
    b_re2     uuid;
    p_cyr     text;
    p_pref    text;
    p_long    text;
    p_bg_edge text;
    p_cov_sp  text;
    p_cov_re  text;
    first_id  bigint;
    page2     text[];
  begin
    perform pg_temp.act(o);

    p_cov_sp := o::text || '/my cover.webp';
    p_cov_re := o::text || '/requeue-cover.webp';
    insert into storage.objects (bucket_id, name, owner) values
      ('book-covers', p_cov_sp, o),
      ('book-covers', p_cov_re, o);

    insert into public.books (user_id, title, cover)
    values (o, 'Edge1', 'https://x.test/storage/v1/object/public/book-covers/' || o::text || '/my%20cover.webp?t=1')
    returning id into b_edge1;

    insert into public.books (user_id, title)
    values (o, 'Edge2')
    returning id into b_edge2;

    p_cyr     := o::text || '/' || b_edge1::text || '/обложка.webp';
    p_pref    := o::text || '/' || b_edge1::text || '/1.webp';
    p_long    := o::text || '/' || b_edge1::text || '/1.webp.bak';
    p_bg_edge := o::text || '/' || b_edge1::text || '/background';

    insert into storage.objects (bucket_id, name, owner) values
      ('chapter-images', p_cyr, o),
      ('chapter-images', p_pref, o),
      ('chapter-images', p_long, o),
      ('map-backgrounds', p_bg_edge, o);

    -- b_edge2 ссылается на p_cyr (через %XX), на p_long (префикс p_pref!),
    -- на битые %ZZ/%FF/%00 и на map-backgrounds с префиксной коллизией (.../background2).
    insert into public.chapters (book_id, user_id, title, content)
    values (b_edge2, o, 'EdgeCh',
      '<p><img src="https://x.test/storage/v1/object/public/chapter-images/' || o::text || '/' || b_edge1::text || '/%D0%BE%D0%B1%D0%BB%D0%BE%D0%B6%D0%BA%D0%B0.webp?v=1"></p>' ||
      '<p><img src="https://x.test/storage/v1/object/public/chapter-images/' || p_long || '"></p>' ||
      '<p><img src="https://x.test/storage/v1/object/public/chapter-images/' || o::text || '/' || b_edge1::text || '/broken%ZZ%FF%00.webp"></p>');

    update public.books
       set map_bg_url = 'https://x.test/storage/v1/object/public/map-backgrounds/' || p_bg_edge || '2'
     where id = b_edge2;

    delete from public.books where id = b_edge1;

    -- p_cyr и p_long НЕ в очереди; p_pref, p_bg_edge и p_cov_sp — В очереди.
    select array_agg(bucket_id || ':' || object_name order by bucket_id, object_name)
      into listed
      from public.list_book_storage_cleanup(b_edge1);

    expected := array[
      'book-covers:'     || p_cov_sp,
      'chapter-images:'  || p_pref,
      'map-backgrounds:' || p_bg_edge
    ];
    select array_agg(x order by x) into expected from unnest(expected) as x;

    if listed is distinct from expected then
      raise exception 'edge cleanup mismatch: got %, expected %', listed, expected;
    end if;

    -- Защищённый кириллический файл нельзя удалить даже напрямую.
    delete from storage.objects where bucket_id = 'chapter-images' and name in (p_cyr, p_long);
    reset role;
    select count(*) into n from storage.objects
     where bucket_id = 'chapter-images' and name in (p_cyr, p_long);
    if n <> 2 then
      raise exception 'percent-encoded or referenced chapter image was deleted';
    end if;

    -- Курсорная пагинация: даже без удаления первой записи p_after_id продвигает выборку.
    perform pg_temp.act(o);
    select q.id into first_id
      from public.list_book_storage_cleanup(b_edge1, 0) q
     order by q.id
     limit 1;
    select array_agg(q.bucket_id || ':' || q.object_name order by q.id)
      into page2
      from public.list_book_storage_cleanup(b_edge1, first_id) q;
    if coalesce(array_length(page2, 1), 0) <> 2 then
      raise exception 'cursor pagination failed: expected 2 remaining items after %, got %', first_id, page2;
    end if;

    -- Повторная постановка в очередь (on conflict do update): обложка из незавершённой очистки b_re1
    -- позже использована в b_re2 и при удалении b_re2 попадает в очередь именно b_re2.
    insert into public.books (user_id, title, cover)
    values (o, 'Re1', 'https://x.test/storage/v1/object/public/book-covers/' || p_cov_re)
    returning id into b_re1;
    delete from public.books where id = b_re1;
    -- Не удаляем и не ack'аем p_cov_re (имитация закрытой вкладки).

    insert into public.books (user_id, title, cover)
    values (o, 'Re2', 'https://x.test/storage/v1/object/public/book-covers/' || p_cov_re)
    returning id into b_re2;
    delete from public.books where id = b_re2;

    select array_agg(bucket_id || ':' || object_name)
      into listed
      from public.list_book_storage_cleanup(b_re2);
    if listed is distinct from array['book-covers:' || p_cov_re] then
      raise exception 'requeued cover missing from second book cleanup: %', listed;
    end if;

    -- storage_path_from_url совпадает с JS storagePathFromPublicUrl даже при повторении имени бакета в пути.
    reset role;
    if private.storage_path_from_url(
      'https://x.test/storage/v1/object/public/book-covers/' || o::text || '/book-covers/nested.webp?t=1#h',
      'book-covers'
    ) is distinct from (o::text || '/book-covers/nested.webp') then
      raise exception 'storage_path_from_url failed on repeated bucket segment';
    end if;

    -- Защита от длинного %XX-кандидата в html_references_chapter_image (не падает и не даёт ложного совпадения).
    if private.html_references_chapter_image(
      '<img src="https://x.test/storage/v1/object/public/chapter-images/' || p_pref || repeat('%20', 5000) || '">',
      p_pref
    ) then
      raise exception 'html_references_chapter_image falsely matched oversized percent-encoded URL';
    end if;

    -- Сбой внутри триггера enqueue_book_storage_cleanup не ломает DELETE FROM public.books.
    declare
      b_trig_fail uuid;
    begin
      perform pg_temp.act(o);
      insert into public.books (user_id, title) values (o, 'TriggerFail') returning id into b_trig_fail;
      insert into storage.objects (bucket_id, name, owner)
      values ('chapter-images', o::text || '/' || b_trig_fail::text || '/fail.webp', o);

      reset role;
      execute format($fn$
        create or replace function private._test_fail_cleanup_insert()
        returns trigger language plpgsql as $t$
        begin
          if new.book_id = %L::uuid then
            raise exception 'simulated cleanup queue failure';
          end if;
          return new;
        end;
        $t$;
      $fn$, b_trig_fail);
      create trigger _test_fail_cleanup_insert
        before insert on private.book_storage_cleanup
        for each row execute function private._test_fail_cleanup_insert();

      perform pg_temp.act(o);
      delete from public.books where id = b_trig_fail;

      reset role;
      drop trigger if exists _test_fail_cleanup_insert on private.book_storage_cleanup;
      drop function if exists private._test_fail_cleanup_insert();

      if exists (select 1 from public.books where id = b_trig_fail) then
        raise exception 'book deletion was blocked by cleanup trigger error';
      end if;
    end;

    -- 30-дневная чистка очереди в триггере: строка старше 30 дней с pending_delete = true
    -- сохраняется, пока объект существует в storage.objects, и удаляется, когда объекта уже нет.
    declare
      b_stale_src   uuid;
      b_stale_trig1 uuid;
      b_stale_trig2 uuid;
      p_stale_live  text;
    begin
      perform pg_temp.act(o);
      insert into public.books (user_id, title) values (o, 'StaleSrc') returning id into b_stale_src;
      p_stale_live := o::text || '/' || b_stale_src::text || '/stale-live.webp';
      insert into storage.objects (bucket_id, name, owner)
      values ('chapter-images', p_stale_live, o);
      delete from public.books where id = b_stale_src;

      reset role;
      update private.book_storage_cleanup
         set created_at = now() - interval '31 days'
       where bucket_id = 'chapter-images' and object_name = p_stale_live;

      perform pg_temp.act(o);
      insert into public.books (user_id, title) values (o, 'StaleTrig1') returning id into b_stale_trig1;
      delete from public.books where id = b_stale_trig1;

      reset role;
      if not exists (
        select 1 from private.book_storage_cleanup
         where bucket_id = 'chapter-images'
           and object_name = p_stale_live
           and pending_delete
      ) then
        raise exception '30-day cleanup removed pending_delete row while storage object still exists';
      end if;

      perform pg_temp.act(o);
      if not exists (
        select 1 from public.list_book_storage_cleanup(b_stale_src)
         where bucket_id = 'chapter-images' and object_name = p_stale_live
      ) then
        raise exception 'owner lost pending_delete cleanup item after 30 days while object still exists';
      end if;

      -- Удаляем объект из storage.objects без ack, затем запускаем триггер снова.
      delete from storage.objects where bucket_id = 'chapter-images' and name = p_stale_live;
      insert into public.books (user_id, title) values (o, 'StaleTrig2') returning id into b_stale_trig2;
      delete from public.books where id = b_stale_trig2;

      reset role;
      if exists (
        select 1 from private.book_storage_cleanup
         where bucket_id = 'chapter-images' and object_name = p_stale_live
      ) then
        raise exception '30-day cleanup failed to remove stale row after storage object was deleted';
      end if;
    end;
  end;

  -- ============================================================
  -- Удаление аккаунта пользователя с книгой и файлами не падает на FK.
  -- ============================================================
  perform pg_temp.act(o_del);
  insert into public.books (user_id, title) values (o_del, 'Книга удаляемого') returning id into book_del;
  insert into storage.objects (bucket_id, name, owner)
  values ('chapter-images', o_del::text || '/' || book_del::text || '/a.webp', o_del);
  reset role;

  set local role supabase_auth_admin;
  delete from auth.users where id = o_del;
  reset role;
  if exists (select 1 from public.books where id = book_del) then
    raise exception 'account deletion failed to delete book';
  end if;

  -- ============================================================
  -- Анонимный доступ к RPC закрыт.
  -- ============================================================
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  if not pg_temp.fails(format($q$ select * from public.list_book_storage_cleanup(%L) $q$, book_seq)) then
    raise exception 'anon called list_book_storage_cleanup';
  end if;
  if not pg_temp.fails(format($q$ select public.ack_book_storage_cleanup(%L, 'chapter-images', array['x']) $q$, book_seq)) then
    raise exception 'anon called ack_book_storage_cleanup';
  end if;
end $$;

-- ============================================================
-- 20261216140000: картинка, на которую ссылается только корзина глав другой книги.
-- ============================================================
do $$
declare
  x        uuid := gen_random_uuid();
  src      uuid;
  copy     uuid;
  ch       uuid;
  folder   text;
  upper_id boolean;
  p_text   text; -- ссылка только из текста удалённой главы
  p_ver    text; -- ссылка только из её версии
  p_free   text; -- ни одной ссылки
begin
  reset role;
  insert into auth.users (id, email) values (x, 'x-' || x || '@example.test');
  insert into public.profiles (user_id, plan) values (x, 'lifetime')
  on conflict (user_id) do update set plan = excluded.plan;

  -- UUID книги в пути обычный и заглавный: триггер проверяет ссылки разными ветками.
  foreach upper_id in array array[false, true] loop
    perform pg_temp.act(x);
    insert into public.books (user_id, title) values (x, 'Оригинал') returning id into src;
    insert into public.books (user_id, title) values (x, 'Копия') returning id into copy;
    folder := x::text || '/' || case when upper_id then upper(src::text) else src::text end || '/';
    p_text := folder || 'in-text.webp';
    p_ver  := folder || 'in-version.webp';
    p_free := folder || 'free.webp';
    insert into storage.objects (bucket_id, name, owner)
    values ('chapter-images', p_text, x), ('chapter-images', p_ver, x), ('chapter-images', p_free, x);

    insert into public.chapters (book_id, user_id, title, content, position)
    values (copy, x, 'Глава',
      '<p><img src="https://x.test/storage/v1/object/public/chapter-images/' || p_text || '"></p>', 0)
    returning id into ch;
    insert into public.chapter_versions (chapter_id, user_id, content, trigger)
    values (ch, x,
      '<p><img src="https://x.test/storage/v1/object/public/chapter-images/' || p_ver || '"></p>', 'manual');
    delete from public.chapters where id = ch;
    delete from public.books where id = src;
    reset role;

    if not exists (select 1 from public.deleted_chapters d where d.chapter_id = ch) then
      raise exception 'chapter did not reach the trash';
    end if;
    if exists (select 1 from private.book_storage_cleanup q
                where q.object_name in (p_text, p_ver) and q.pending_delete) then
      raise exception 'image of a trashed chapter is queued for deletion (upper=%)', upper_id;
    end if;
    if not exists (select 1 from private.book_storage_cleanup q
                    where q.object_name = p_free and q.pending_delete) then
      raise exception 'unreferenced image is not queued for deletion (upper=%)', upper_id;
    end if;

    perform pg_temp.act(x);
    if private.can_delete_chapter_image(p_text) or private.can_delete_chapter_image(p_ver) then
      raise exception 'owner may delete an image of a trashed chapter (upper=%)', upper_id;
    end if;
    if not private.can_delete_chapter_image(p_free) then
      raise exception 'owner may not delete an unreferenced image (upper=%)', upper_id;
    end if;
    reset role;
  end loop;
end $$;

rollback;
