-- Проверка 20261226120000_service_letters.sql и 20261226130000_welcome_letter.sql. Запускать в изолированном окружении.
begin;

create function pg_temp.person(p_name text, p_email text default null) returns uuid language plpgsql as $$
declare u uuid := gen_random_uuid();
begin
  -- Давно зарегистрирован: приветствие ему не положено, новичков заводит раздел 5.
  insert into auth.users (id, email, email_confirmed_at, created_at)
  values (u, coalesce(p_email, p_name || '-' || u || '@example.test'), now(), now() - interval '10 days');
  insert into pg_temp.people values (p_name, u);
  return u;
end $$;

create temp table people (name text primary key, id uuid);
create temp table got (name text, letter text, ends_at timestamptz, email text, variant text);

create function pg_temp.collect(p_user uuid default null) returns void language sql as $$
  truncate pg_temp.got;
  insert into pg_temp.got
  select p.name, c.letter, c.ends_at, c.email, c.variant
    from public.claim_service_letters(p_user) c join pg_temp.people p on p.id = c.user_id;
$$;

create function pg_temp.expect(p_case text, p_want text) returns void language plpgsql as $$
declare v text;
begin
  select coalesce(string_agg(name || ':' || letter || coalesce('/' || variant, ''), ' ' order by name, letter), '') into v from pg_temp.got;
  if v <> p_want then raise exception '%: ждали «%», получили «%»', p_case, p_want, v; end if;
end $$;

do $$
declare
  r text;
  u uuid;
  -- Полдень завтрашнего и послезавтрашнего дня по Москве: не зависит от времени запуска.
  tomorrow timestamptz := ((now() at time zone 'Europe/Moscow')::date + 1 + time '12:00') at time zone 'Europe/Moscow';
  later    timestamptz := ((now() at time zone 'Europe/Moscow')::date + 7 + time '12:00') at time zone 'Europe/Moscow';
  expired  timestamptz := now() - interval '3 days';
begin
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.claim_service_letters(uuid)', 'EXECUTE')
       or has_function_privilege(r, 'public.release_service_letter(uuid, text, timestamptz)', 'EXECUTE')
       or has_table_privilege(r, 'private.service_letters', 'SELECT') then
      raise exception '% видит служебные письма', r;
    end if;
  end loop;

  -- 1. Проба началась: сама, вручную; не пишем оплатившему, тестовому, без почты, давно начавшему.
  foreach r in array array['a_auto', 'a_manual', 'a_lifetime', 'a_pro', 'a_test', 'a_banned', 'a_old', 'a_tg'] loop
    u := pg_temp.person(r, case when r = 'a_tg' then 'tg-letters@telegram.local' end);
    update public.profiles set trial_used = true, trial_ends_at = later,
      trial_started_at = case when r = 'a_old' then now() - interval '2 days' else now() - interval '1 hour' end,
      trial_source = case when r = 'a_manual' then 'manual' else 'auto' end,
      plan = case r when 'a_lifetime' then 'lifetime' when 'a_pro' then 'pro' else 'free' end,
      plan_expires_at = case when r = 'a_pro' then now() + interval '20 days' end,
      -- Почту для писем о книге на служебные письма не берём.
      contact_email = case when r = 'a_tg' then 'anna@example.test' end,
      is_test = (r = 'a_test')
    where user_id = u;
  end loop;
  update auth.users set banned_until = now() + interval '1 day' where id = (select id from people where name = 'a_banned');
  perform pg_temp.collect();
  perform pg_temp.expect('проба началась', 'a_auto:trial_started/auto a_manual:trial_started/manual');
  perform pg_temp.collect();
  perform pg_temp.expect('повторный запуск', '');

  -- Письмо не ушло: возвращается в очередь.
  perform public.release_service_letter((select id from people where name = 'a_auto'), 'trial_started', later);
  perform pg_temp.collect();
  perform pg_temp.expect('после сбоя отправки', 'a_auto:trial_started/auto');

  -- 2. Проба заканчивается: накануне, один раз; купившему Pro не пишем.
  foreach r in array array['b_tomorrow', 'b_bought'] loop
    u := pg_temp.person(r);
    update public.profiles set trial_used = true, trial_started_at = now() - interval '6 days', trial_ends_at = tomorrow,
      plan = case when r = 'b_bought' then 'pro' else 'free' end,
      plan_expires_at = case when r = 'b_bought' then now() + interval '30 days' end
    where user_id = u;
  end loop;
  perform pg_temp.collect();
  perform pg_temp.expect('проба заканчивается', 'b_tomorrow:trial_ending');

  -- 3. Отмена: сразу и только этому автору; без отмены, после срока и при начатом списании письма нет.
  foreach r in array array['c_cancelled', 'c_other', 'c_active', 'c_past', 'c_charging', 'c_tg'] loop
    u := pg_temp.person(r, case when r = 'c_tg' then 'tg-paid@telegram.local' end);
    update public.profiles set plan = 'pro', recurring_inv_id = '1', cancel_at_period_end = (r <> 'c_active'),
      plan_expires_at = case when r = 'c_past' then now() - interval '1 hour' else later end,
      billing_email = case when r = 'c_tg' then 'payer@example.test' end
    where user_id = u;
    if r = 'c_charging' then
      insert into public.payments (user_id, inv_id, plan, amount, source, for_expiry, paid_at)
      values (u, 'letters-1', 'pro', 399, 'recurring', later, now());
    end if;
    perform pg_temp.collect(u);
    perform pg_temp.expect('отмена ' || r, case when r in ('c_cancelled', 'c_other', 'c_tg') then r || ':renewal_cancelled' else '' end);
    if r = 'c_tg' and (select email from got) <> 'payer@example.test' then raise exception 'адрес плательщика'; end if;
    -- Возобновил и отменил снова за тот же период: второго письма нет.
    perform pg_temp.collect(u);
    perform pg_temp.expect('вторая отмена ' || r, '');
  end loop;

  -- Письмо сразу не ушло: повторяет запуск по расписанию, но только тому, кто отменил сам.
  perform public.release_service_letter(id, 'renewal_cancelled', later) from people where name in ('c_cancelled', 'c_other');
  insert into public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
  values ('00000000-0000-0000-0000-000000000000', 'system', 'subscription_cancelled', (select id from people where name = 'c_cancelled'), '{}');
  perform pg_temp.collect();
  perform pg_temp.expect('повтор отмены', 'c_cancelled:renewal_cancelled');

  -- 4. Pro закончился: настоящий перевод на Free.
  delete from public.profiles p using people x where x.id = p.user_id and x.name like 'c\_%';
  foreach r in array array['d_cancelled', 'd_declined', 'd_norenew', 'd_again', 'd_trial', 'd_running'] loop
    u := pg_temp.person(r);
    update public.profiles set plan = 'pro',
      plan_expires_at = case when r = 'd_running' then later else expired - interval '1 day' end,
      cancel_at_period_end = (r in ('d_cancelled', 'd_again', 'd_trial')),
      recurring_inv_id = case when r <> 'd_norenew' then '1' end,
      last_billed_expiry = case when r = 'd_declined' then expired - interval '1 day' end,
      last_billed_at = case when r = 'd_declined' then now() - interval '2 days' end,
      billing_attempts = case when r = 'd_declined' then 4 else 0 end,
      billing_failure_notified_for = case when r = 'd_declined' then expired - interval '1 day' end
    where user_id = u;
  end loop;
  perform public.downgrade_expired_subscriptions();
  update public.profiles set plan = 'pro', plan_expires_at = now() + interval '30 days'
   where user_id = (select id from people where name = 'd_again');
  update public.profiles set trial_started_at = now() - interval '3 days', trial_ends_at = later
   where user_id = (select id from people where name = 'd_trial');
  perform pg_temp.collect();
  perform pg_temp.expect('Pro закончился', 'd_cancelled:pro_ended d_declined:pro_ended/declined d_norenew:pro_ended');
  if exists (select 1 from got where ends_at <> expired - interval '1 day') then raise exception 'дата конца Pro'; end if;
  perform pg_temp.collect();
  perform pg_temp.expect('Pro закончился, повтор', '');

  -- 5. Приветствие: новичку с почтой, один раз; прежним авторам, на пробе, оплатившим и тестовым — нет.
  foreach r in array array['e_new', 'e_book', 'e_sample', 'e_old', 'e_trial', 'e_paid', 'e_test', 'e_tg'] loop
    u := pg_temp.person(r, case when r = 'e_tg' then 'tg-new@telegram.local' end);
    update auth.users set created_at = now() - case when r = 'e_old' then interval '25 hours' else interval '14 hours' end where id = u;
    update public.profiles set is_test = (r = 'e_test'),
      contact_email = case when r = 'e_tg' then 'boris@example.test' end,
      plan = case when r = 'e_paid' then 'lifetime' else 'free' end,
      trial_used = (r = 'e_trial'), trial_source = case when r = 'e_trial' then 'auto' end,
      trial_started_at = case when r = 'e_trial' then now() - interval '1 hour' end,
      trial_ends_at = case when r = 'e_trial' then later end
    where user_id = u;
    if r in ('e_book', 'e_sample') then
      insert into public.books (user_id, title, is_sample) values (u, 'Книга', r = 'e_sample');
    end if;
  end loop;
  perform pg_temp.collect();
  perform pg_temp.expect('приветствие', 'e_book:welcome/has_book e_new:welcome e_sample:welcome e_trial:trial_started/auto');
  perform pg_temp.collect();
  perform pg_temp.expect('приветствие, повтор', '');

  -- Письмо не ушло: возвращается в очередь по той же дате.
  perform public.release_service_letter(id, 'welcome', (select created_at from auth.users a where a.id = people.id)) from people where name = 'e_new';
  perform pg_temp.collect();
  perform pg_temp.expect('приветствие после сбоя', 'e_new:welcome');

  -- Проба включилась в день приветствия: письмо о ней ждёт следующего дня.
  update public.profiles set trial_used = true, trial_source = 'auto', trial_started_at = now(), trial_ends_at = later
   where user_id = (select id from people where name = 'e_new');
  perform pg_temp.collect();
  perform pg_temp.expect('два письма в один день', '');
  update private.service_letters s set sent_at = now() - interval '1 day'
   where s.letter = 'welcome' and s.user_id = (select id from people where name = 'e_new');
  update public.profiles set trial_started_at = now() - interval '25 hours'
   where user_id = (select id from people where name = 'e_new');
  perform pg_temp.collect();
  perform pg_temp.expect('письмо о пробе на следующий день', 'e_new:trial_started/auto');

  -- Удалённый аккаунт забирает свои отметки.
  delete from auth.users where id = (select id from people where name = 'b_tomorrow');
  if exists (select 1 from private.service_letters s join people p on p.id = s.user_id where p.name = 'b_tomorrow') then
    raise exception 'отметки пережили аккаунт';
  end if;
end $$;

rollback;
