-- Хранение автокопий глав считается по тарифу владельца книги (L-14).
-- Запускать в изолированном окружении.
begin;

create or replace function pg_temp.set_plan(p_uid uuid, p_kind text) returns void
language plpgsql as $$
begin
  insert into public.profiles (user_id) values (p_uid) on conflict (user_id) do nothing;
  update public.profiles
     set plan            = case when p_kind in ('pro', 'expired_pro') then 'pro'
                                when p_kind = 'lifetime' then 'lifetime'
                                else 'free' end,
         plan_expires_at = case p_kind when 'pro' then now() + interval '30 days'
                                       when 'expired_pro' then now() - interval '1 day' end,
         trial_ends_at   = case p_kind when 'trial' then now() + interval '5 days'
                                       when 'expired_trial' then now() - interval '1 day' end
   where user_id = p_uid;
end $$;

-- Книга владельца с редактором и главой; у главы p_recent свежих автокопий (1…p_recent дней),
-- p_old старых (31… дней) и одна именованная версия возрастом 60 дней. Затем p_writer
-- ('owner' или 'editor') сохраняет ещё один автоснимок под своими правами.
create or replace function pg_temp.scenario(
  p_owner_kind text, p_editor_kind text, p_writer text, p_recent int, p_old int,
  out autos int, out oldest_days int, out named int
) language plpgsql as $$
declare
  o uuid := gen_random_uuid();
  e uuid := gen_random_uuid();
  w uuid;
  book uuid;
  ch uuid;
begin
  -- Подготовка без пользователя: иначе триггер set_user_id подменит автора строк.
  perform set_config('request.jwt.claims', '', true);
  insert into auth.users (id, email) values
    (o, 'o-' || o || '@example.test'), (e, 'e-' || e || '@example.test');
  perform pg_temp.set_plan(o, p_owner_kind);
  perform pg_temp.set_plan(e, p_editor_kind);
  insert into public.books (user_id, title) values (o, 'Книга') returning id into book;
  insert into public.chapters (book_id, user_id, title) values (book, o, 'Глава') returning id into ch;
  insert into public.book_collaborators (book_id, user_id, role) values (book, e, 'editor');

  -- Именованные вставки не запускают чистку; метку снимаем уже после заполнения.
  insert into public.chapter_versions (chapter_id, user_id, content, trigger, label, created_at)
  select ch, o, 'recent ' || i, 'timer', 'seed', now() - make_interval(days => i)
    from generate_series(1, p_recent) i;
  insert into public.chapter_versions (chapter_id, user_id, content, trigger, label, created_at)
  select ch, o, 'old ' || i, 'timer', 'seed', now() - make_interval(days => 30 + i)
    from generate_series(1, p_old) i;
  update public.chapter_versions set label = null where chapter_id = ch;
  insert into public.chapter_versions (chapter_id, user_id, content, trigger, label, created_at)
  values (ch, o, 'веха', 'manual', 'Веха', now() - interval '60 days');

  w := case p_writer when 'owner' then o else e end;
  perform set_config('request.jwt.claims',
    json_build_object('sub', w, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  insert into public.chapter_versions (chapter_id, user_id, content, trigger)
  values (ch, w, 'новый текст', 'timer');
  execute 'reset role';

  select count(*) filter (where v.label is null),
         max(extract(day from now() - v.created_at)) filter (where v.label is null),
         count(*) filter (where v.label is not null)
    into autos, oldest_days, named
    from public.chapter_versions v
   where v.chapter_id = ch;
end $$;

do $$
declare
  r record;
  owner_kind text;
  editor_kind text;
  writer text;
  paid boolean;
  want_autos int;
  want_oldest int;
  errors text := '';
begin
  -- Случай из L-14: 25 копий у Lifetime-владельца и один автоснимок бесплатного редактора.
  select * into r from pg_temp.scenario('lifetime', 'free', 'editor', 25, 0);
  if r.autos <> 26 then
    raise exception 'L-14: бесплатный редактор обрезал историю Lifetime-владельца: осталось % из 26', r.autos;
  end if;

  -- Все сочетания: 15 свежих и 10 старых копий. Платный владелец: уходят только старше
  -- 30 дней (15 + новая). Бесплатный: остаются 10 последних (новая и 9 дней назад).
  foreach owner_kind in array array['free', 'pro', 'lifetime', 'trial', 'expired_pro', 'expired_trial'] loop
    foreach editor_kind in array array['free', 'pro', 'lifetime', 'trial', 'expired_pro', 'expired_trial'] loop
      foreach writer in array array['owner', 'editor'] loop
        paid := owner_kind in ('pro', 'lifetime', 'trial');
        want_autos := case when paid then 16 else 10 end;
        want_oldest := case when paid then 15 else 9 end;
        select * into r from pg_temp.scenario(owner_kind, editor_kind, writer, 15, 10);
        if r.autos <> want_autos or r.oldest_days <> want_oldest or r.named <> 1 then
          errors := errors || format(
            E'\n  владелец %s, редактор %s, пишет %s: автокопий %s (ждали %s), старшей %s дн. (ждали %s), именованных %s',
            owner_kind, editor_kind, writer, r.autos, want_autos, r.oldest_days, want_oldest, r.named);
        end if;
      end loop;
    end loop;
  end loop;

  if errors <> '' then
    raise exception 'хранение не по тарифу владельца:%', errors;
  end if;
end $$;

rollback;
