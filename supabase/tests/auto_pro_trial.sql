-- Проверка 20261225100000_auto_pro_trial.sql. Запускать в изолированном окружении.
begin;

do $$
declare
  kinds text[] := array['words', 'few', 'import', 'empty_import', 'sample', 'guest', 'manual', 'used', 'pro', 'expired_pro', 'lifetime'];
  k text;
  u uuid;
  v_owner uuid;
  v_book uuid;
  v_res jsonb;
  v_prof public.profiles%rowtype;
  v_lead json;
begin
  if has_function_privilege('anon', 'public.start_auto_trial()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.grant_pro_trial(uuid, text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.grant_pro_trial(uuid, text)', 'EXECUTE') then
    raise exception 'trial can be granted without checks';
  end if;
  if has_column_privilege('authenticated', 'public.profiles', 'trial_source', 'UPDATE') then
    raise exception 'user can rewrite trial_source';
  end if;

  foreach k in array kinds loop
    u := gen_random_uuid(); v_book := gen_random_uuid();
    insert into auth.users (id, email) values (u, k || '-' || u || '@example.test');
    v_owner := u;
    if k = 'guest' then
      -- Пишет соавтором: книга чужая.
      v_owner := gen_random_uuid();
      insert into auth.users (id, email) values (v_owner, 'owner-' || v_owner || '@example.test');
    end if;
    insert into public.books (id, user_id, title, is_sample, imported_words)
    values (v_book, v_owner, 'Роман', k = 'sample', case when k in ('import', 'empty_import') then 40 else 0 end);
    -- Слова книги считает триггер по главам.
    if k <> 'empty_import' then
      insert into public.chapters (book_id, user_id, title, words)
      values (v_book, u, 'Глава 1', case k when 'few' then 499 when 'import' then 40 else 500 end);
    end if;
    update public.profiles set
      plan = case when k in ('pro', 'expired_pro') then 'pro' when k = 'lifetime' then 'lifetime' else plan end,
      plan_expires_at = case k when 'pro' then now() + interval '5 days' when 'expired_pro' then now() - interval '1 day' end,
      trial_used = (k = 'used'),
      trial_started_at = case when k = 'used' then now() - interval '30 days' end,
      trial_ends_at = case when k = 'used' then now() - interval '23 days' end
    where user_id = u;

    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    set local role authenticated;
    if k = 'manual' then
      v_res := public.start_pro_trial();
      if public.start_auto_trial() is not null then raise exception 'second trial after manual one'; end if;
    else
      v_res := public.start_auto_trial();
    end if;
    reset role;

    select * into v_prof from public.profiles where user_id = u;
    if k in ('words', 'import', 'manual') then
      if v_res is null or not v_prof.trial_used
         or v_prof.trial_ends_at is distinct from v_prof.trial_started_at + interval '7 days'
         or v_prof.trial_source is distinct from (case k when 'manual' then 'manual' else 'auto' end)
         or not public.is_paid(u) then
        raise exception '%: trial was not started: %', k, row_to_json(v_prof);
      end if;
      if (select count(*) from public.admin_audit_log
           where target_user_id = u and action = 'trial_started' and payload ->> 'source' = v_prof.trial_source) <> 1 then
        raise exception '%: audit row is missing or doubled', k;
      end if;
    elsif v_res is not null or v_prof.trial_source is not null
       or (k <> 'used' and v_prof.trial_started_at is not null) then
      raise exception '%: trial must not start: %', k, v_res;
    end if;

    if k = 'words' then
      -- Повтор ничего не продлевает, а ручная кнопка отвечает понятной ошибкой.
      update public.profiles set trial_ends_at = now() - interval '1 day' where user_id = u;
      set local role authenticated;
      if public.start_auto_trial() is not null then raise exception 'trial started twice'; end if;
      begin
        perform public.start_pro_trial();
        raise exception 'manual trial after auto one';
      exception when sqlstate 'P0001' then
        if sqlerrm <> 'trial_already_used' then raise; end if;
      end;
      reset role;
      if public.is_paid(u) then raise exception 'expired trial still paid'; end if;
    end if;

    if k in ('words', 'manual') then
      perform set_config('request.jwt.claims',
        json_build_object('sub', u, 'role', 'authenticated', 'app_metadata', json_build_object('role', 'admin'))::text, true);
      select l into v_lead from json_array_elements(public.get_admin_leads()) l where (l ->> 'id')::uuid = u;
      if (v_lead ->> 'trial', v_lead ->> 'trial_auto') is distinct from ((k = 'manual')::text, (k = 'words')::text) then
        raise exception '%: unexpected lead: %', k, v_lead;
      end if;
    end if;
  end loop;
end $$;

rollback;
