-- Проверка 20261226140000_subscription_pause.sql (G-3): пауза подписки не списывает деньги и не теряет карту.
-- Запускать в изолированном окружении (npm run db:replay).
begin;

create temp table people (name text primary key, id uuid);

-- Подписчик с картой: monthly, оплачено до p_expiry.
create function pg_temp.author(p_name text, p_expiry timestamptz default now() + interval '10 days') returns uuid
language plpgsql as $$
declare u uuid := gen_random_uuid();
begin
  insert into auth.users (id, email, email_confirmed_at, created_at)
  values (u, p_name || '-' || u || '@example.test', now(), now() - interval '90 days');
  update public.profiles set plan = 'pro', plan_interval = 'monthly', plan_expires_at = p_expiry,
    recurring_inv_id = 'mandate-' || p_name where user_id = u;
  insert into pg_temp.people values (p_name, u);
  return u;
end $$;

create function pg_temp.id(p_name text) returns uuid language sql as $$ select id from pg_temp.people where name = p_name $$;
create function pg_temp.prof(p_name text) returns public.profiles language sql as $$
  select p.* from public.profiles p where p.user_id = pg_temp.id(p_name)
$$;

-- «Прошло время»: сдвинуть конец периода и паузу вместе, иначе пауза снимется как чужая.
create function pg_temp.age(p_name text, p_expiry timestamptz, p_until timestamptz) returns void language sql as $$
  update public.profiles set plan_expires_at = p_expiry, paused_for_expiry = p_expiry, paused_until = p_until
   where user_id = pg_temp.id(p_name)
$$;

create function pg_temp.pause(p_name text, p_months int) returns text language sql as $$
  select public.set_subscription_pause(pg_temp.id(p_name), p_months) ->> 'status'
$$;
create function pg_temp.is_due(p_name text) returns boolean language sql as $$
  select exists (select 1 from public.get_billing_due() where user_id = pg_temp.id(p_name))
$$;
create function pg_temp.claim(p_name text) returns int language sql as $$
  select public.claim_billing_attempt(pg_temp.id(p_name), (pg_temp.prof(p_name)).plan_expires_at, 4, 'monthly', null)
$$;
create function pg_temp.check_(p_case text, p_ok boolean) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'пауза: %', p_case; end if;
end $$;

do $$
declare
  r text;
  u uuid;
  -- Полдень по Москве через n дней: дата списания не зависит от часа запуска.
  today    date := (now() at time zone 'Europe/Moscow')::date;
  in_2     timestamptz := ((now() at time zone 'Europe/Moscow')::date + 2 + time '12:00') at time zone 'Europe/Moscow';
  tonight  timestamptz := ((now() at time zone 'Europe/Moscow')::date + time '23:59') at time zone 'Europe/Moscow';
  expired  timestamptz := now() - interval '40 days';
  rem      record;
begin
  -- ── Права: поля паузы пишет только сервер ─────────────────────────────────
  foreach r in array array['anon', 'authenticated'] loop
    perform pg_temp.check_(r || ' вызывает паузу', not has_function_privilege(r, 'public.set_subscription_pause(uuid, integer)', 'EXECUTE'));
    perform pg_temp.check_(r || ' пишет paused_until', not has_column_privilege(r, 'public.profiles', 'paused_until', 'UPDATE')
      and not has_column_privilege(r, 'public.profiles', 'paused_for_expiry', 'UPDATE')
      and not has_column_privilege(r, 'public.profiles', 'paused_until', 'INSERT'));
    perform pg_temp.check_(r || ' вызывает напоминания', not has_function_privilege(r, 'public.get_renewal_reminders_due()', 'EXECUTE'));
  end loop;

  -- ── Кому пауза доступна ──────────────────────────────────────────────────
  foreach r in array array['n_annual', 'n_cancelled', 'n_nocard', 'n_expired', 'n_lifetime', 'n_started', 'n_pending'] loop
    u := pg_temp.author(r);
    update public.profiles set
      plan_interval = case when r = 'n_annual' then 'annual' else 'monthly' end,
      cancel_at_period_end = (r = 'n_cancelled'),
      recurring_inv_id = case when r <> 'n_nocard' then 'm' end,
      plan_expires_at = case when r = 'n_expired' then now() - interval '1 hour' else now() + interval '10 days' end,
      plan = case when r = 'n_lifetime' then 'lifetime' else 'pro' end
    where user_id = u;
    if r = 'n_started' then update public.profiles set last_billed_expiry = plan_expires_at where user_id = u; end if;
    if r = 'n_pending' then
      insert into public.payments (user_id, inv_id, plan, amount, source, for_expiry, paid_at)
      values (u, 'pause-pending', 'pro', 399, 'recurring', (pg_temp.prof(r)).plan_expires_at, now());
    end if;
    perform pg_temp.check_('нельзя ' || r, pg_temp.pause(r, 1) = case when r in ('n_started', 'n_pending') then 'renewal_started' else 'not_eligible' end);
    perform pg_temp.check_('без полей паузы ' || r, (pg_temp.prof(r)).paused_until is null);
  end loop;

  perform pg_temp.author('a');
  begin
    perform pg_temp.pause('a', 4);
    raise exception 'пауза: 4 месяца приняты';
  exception when invalid_parameter_value then null;
  end;
  perform pg_temp.check_('снимать нечего', pg_temp.pause('a', 0) = 'not_paused');

  -- ── Пауза в оплаченном периоде ───────────────────────────────────────────
  perform pg_temp.author('p', in_2);
  update public.profiles set annual_renewal_at = plan_expires_at, annual_renewal_amount = 3490, billing_attempts = 2
   where user_id = pg_temp.id('p');
  perform pg_temp.check_('оформлена', pg_temp.pause('p', 2) = 'paused');
  perform pg_temp.check_('дата возобновления', (pg_temp.prof('p')).paused_until = in_2 + interval '2 months'
    and (pg_temp.prof('p')).paused_for_expiry = in_2);
  perform pg_temp.check_('переход на год отменён', (pg_temp.prof('p')).annual_renewal_at is null and (pg_temp.prof('p')).billing_attempts = 0);
  perform pg_temp.check_('до конца периода Pro', public.is_paid(pg_temp.id('p')));
  perform pg_temp.check_('нет «продлится»', not exists (select 1 from public.get_renewal_reminders_due() where user_id = pg_temp.id('p')));
  begin
    update public.profiles set annual_renewal_at = plan_expires_at, annual_renewal_amount = 3490 where user_id = pg_temp.id('p');
    raise exception 'пауза: переход на год поверх паузы';
  exception when check_violation then null;
  end;
  perform pg_temp.check_('убрать паузу в оплаченном периоде', pg_temp.pause('p', 0) = 'resumed'
    and (pg_temp.prof('p')).paused_until is null and (pg_temp.prof('p')).paused_for_expiry is null);
  perform pg_temp.check_('напоминание вернулось', exists (select 1 from public.get_renewal_reminders_due()
    where user_id = pg_temp.id('p') and not resumes));
  perform pg_temp.check_('и снова пауза', pg_temp.pause('p', 1) = 'paused');

  -- ── Идёт пауза: не списываем ни одним путём, карту не теряем ─────────────
  perform pg_temp.age('p', expired, now() + interval '20 days');
  perform pg_temp.check_('на паузе Free', not public.is_paid(pg_temp.id('p')));
  perform pg_temp.check_('нет в списаниях', not pg_temp.is_due('p'));
  perform pg_temp.check_('нет захвата попытки', pg_temp.claim('p') is null);
  perform public.downgrade_expired_subscriptions();
  perform public.downgrade_expired_subscriptions(interval '0', 0); -- автосписания выключены флагом
  perform pg_temp.check_('не понижен', (pg_temp.prof('p')).plan = 'pro' and (pg_temp.prof('p')).recurring_inv_id = 'mandate-p'
    and (pg_temp.prof('p')).paused_until is not null);
  perform pg_temp.check_('не «подписка закончилась»', not exists (
    select 1 from public.claim_service_letters() where user_id = pg_temp.id('p') and letter in ('pro_ended', 'renewal_cancelled')));

  -- ── Напоминание за 1–3 дня до конца паузы ────────────────────────────────
  perform pg_temp.age('p', expired, in_2);
  select * into rem from public.get_renewal_reminders_due() where user_id = pg_temp.id('p');
  perform pg_temp.check_('напоминание о конце паузы', rem.resumes and rem.plan_expires_at = in_2
    and rem.plan_interval = 'monthly' and rem.renewal_amount is null);
  perform pg_temp.check_('до даты не списываем', not pg_temp.is_due('p') and pg_temp.claim('p') is null);
  perform pg_temp.check_('захват напоминания', public.claim_renewal_reminder(pg_temp.id('p'), in_2, 'monthly', null));
  perform pg_temp.check_('второй раз нет', not public.claim_renewal_reminder(pg_temp.id('p'), in_2, 'monthly', null));
  perform pg_temp.check_('после захвата нет в списке', not exists (select 1 from public.get_renewal_reminders_due() where user_id = pg_temp.id('p')));
  perform public.release_renewal_reminder(pg_temp.id('p'), in_2, 'monthly', null);
  perform pg_temp.check_('письмо не ушло — повторим', public.claim_renewal_reminder(pg_temp.id('p'), in_2, 'monthly', null));

  -- ── Дата наступила: одно списание ────────────────────────────────────────
  perform pg_temp.age('p', expired, tonight);
  perform pg_temp.check_('в дату — к списанию', pg_temp.is_due('p'));
  perform pg_temp.check_('первая попытка', pg_temp.claim('p') = 1);
  perform pg_temp.check_('второй захват в тот же день', pg_temp.claim('p') is null);
  insert into public.payments (user_id, inv_id, plan, amount, source, for_expiry, paid_at)
  values (pg_temp.id('p'), 'pause-charge', 'pro', 399, 'recurring', expired, now());
  update public.profiles set last_billed_at = now() - interval '21 hours' where user_id = pg_temp.id('p');
  -- Планировщик строки с незавершённым счётом пропускает.
  perform pg_temp.check_('незавершённый счёт виден планировщику', (select pending_inv_id from public.get_billing_due()
    where user_id = pg_temp.id('p')) = 'pause-charge');
  perform pg_temp.check_('пока идёт списание, доступ как при продлении', public.is_paid(pg_temp.id('p')));
  perform pg_temp.check_('оплата принята', public.activate_payment('pause-charge', pg_temp.id('p'), 'pro', 399) ->> 'status' = 'activated');
  perform pg_temp.check_('период от оплаты, пауза снята', (pg_temp.prof('p')).plan_expires_at > now() + interval '27 days'
    and (pg_temp.prof('p')).plan_expires_at < now() + interval '32 days'
    and (pg_temp.prof('p')).paused_until is null and not pg_temp.is_due('p') and public.is_paid(pg_temp.id('p')));
  perform pg_temp.check_('повтор вебхука', public.activate_payment('pause-charge', pg_temp.id('p'), 'pro', 399) ->> 'status' = 'duplicate');

  -- ── Карта отказала после паузы: обычные повторы и понижение ──────────────
  perform pg_temp.author('d');
  perform pg_temp.pause('d', 1);
  perform pg_temp.age('d', expired, now() - interval '5 days');
  perform pg_temp.check_('первая попытка d', pg_temp.claim('d') = 1);
  perform public.downgrade_expired_subscriptions();
  perform pg_temp.check_('после одной неудачи карта на месте', (pg_temp.prof('d')).recurring_inv_id = 'mandate-d');
  perform pg_temp.check_('письмо о неудаче', public.claim_billing_failure_notice(pg_temp.id('d'), expired));
  update public.profiles set billing_attempts = 4, last_billed_at = now() - interval '21 hours' where user_id = pg_temp.id('d');
  perform public.downgrade_expired_subscriptions();
  perform pg_temp.check_('понижен после 4 попыток', (pg_temp.prof('d')).plan = 'free' and (pg_temp.prof('d')).recurring_inv_id is null
    and (pg_temp.prof('d')).paused_until is null and (pg_temp.prof('d')).paused_for_expiry is null);
  perform pg_temp.check_('письмо «банк отклонил»', exists (select 1 from public.claim_service_letters()
    where user_id = pg_temp.id('d') and letter = 'pro_ended' and variant = 'declined'));

  -- ── Отмена насовсем после конца периода ──────────────────────────────────
  perform pg_temp.author('c');
  perform pg_temp.pause('c', 3);
  perform pg_temp.age('c', expired, now() + interval '50 days');
  update public.profiles set cancel_at_period_end = true where user_id = pg_temp.id('c');
  insert into public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload)
  values ('00000000-0000-0000-0000-000000000000', 'system', 'subscription_cancelled', pg_temp.id('c'),
          jsonb_build_object('plan_expires_at', expired));
  perform pg_temp.check_('отмена сняла паузу', (pg_temp.prof('c')).paused_until is null);
  perform pg_temp.check_('после отмены не списываем', not pg_temp.is_due('c') and pg_temp.claim('c') is null);
  perform public.downgrade_expired_subscriptions();
  perform pg_temp.check_('мандата не осталось', (pg_temp.prof('c')).plan = 'free' and (pg_temp.prof('c')).recurring_inv_id is null);
  perform pg_temp.check_('письмо об отмене, не «период закончился»', exists (select 1 from public.claim_service_letters()
    where user_id = pg_temp.id('c') and letter = 'pro_ended' and variant = 'cancelled'));

  -- Обычная отмена в оплаченном периоде письмо об окончании не меняет.
  perform pg_temp.author('c2');
  update public.profiles set cancel_at_period_end = true, plan_expires_at = now() - interval '1 hour' where user_id = pg_temp.id('c2');
  insert into public.admin_audit_log (admin_id, admin_email, action, target_user_id, payload, created_at)
  values ('00000000-0000-0000-0000-000000000000', 'system', 'subscription_cancelled', pg_temp.id('c2'),
          jsonb_build_object('plan_expires_at', (pg_temp.prof('c2')).plan_expires_at), now() - interval '10 days');
  perform public.downgrade_expired_subscriptions();
  perform pg_temp.check_('обычное окончание', exists (select 1 from public.claim_service_letters()
    where user_id = pg_temp.id('c2') and letter = 'pro_ended' and variant is null));

  -- ── Вернуться раньше после конца периода ─────────────────────────────────
  perform pg_temp.author('e');
  perform pg_temp.pause('e', 3);
  perform pg_temp.age('e', expired, now() + interval '50 days');
  perform pg_temp.check_('вернуться', pg_temp.pause('e', 0) = 'resumed');
  perform pg_temp.check_('сразу к списанию', (pg_temp.prof('e')).paused_until <= now() and pg_temp.is_due('e'));
  perform pg_temp.check_('двойной клик', pg_temp.pause('e', 0) = 'resumed');
  perform pg_temp.check_('одна попытка', pg_temp.claim('e') = 1 and pg_temp.claim('e') is null);

  -- ── Покупка во время паузы гасит паузу ───────────────────────────────────
  foreach r in array array['b_pro', 'b_life', 'b_refund', 'b_admin'] loop
    perform pg_temp.author(r);
    perform pg_temp.pause(r, 2);
    if r <> 'b_refund' then perform pg_temp.age(r, expired, now() + interval '30 days'); end if;
  end loop;
  perform public.activate_payment('pause-buy', pg_temp.id('b_pro'), 'pro', 399);
  perform pg_temp.check_('новая покупка', (pg_temp.prof('b_pro')).paused_until is null and not pg_temp.is_due('b_pro')
    and (pg_temp.prof('b_pro')).recurring_inv_id = 'pause-buy' and public.is_paid(pg_temp.id('b_pro')));
  perform public.activate_payment('pause-lifetime', pg_temp.id('b_life'), 'lifetime', 4990);
  perform pg_temp.check_('Lifetime', (pg_temp.prof('b_life')).paused_until is null and (pg_temp.prof('b_life')).recurring_inv_id is null);
  insert into public.payments (id, user_id, inv_id, plan, amount, source, paid_at, confirmed_at)
  values (gen_random_uuid(), pg_temp.id('b_refund'), 'pause-refund', 'pro', 399, 'checkout', now(), now());
  perform pg_temp.check_('возврат принят', public.claim_customer_refund(pg_temp.id('b_refund'),
    (select id from public.payments where inv_id = 'pause-refund')) = 'claimed');
  perform public.apply_refund((select id from public.payments where inv_id = 'pause-refund'), 'req');
  perform pg_temp.check_('возврат', (pg_temp.prof('b_refund')).paused_until is null);
  update public.profiles set plan = 'free' where user_id = pg_temp.id('b_admin');
  perform pg_temp.check_('админ сменил план', (pg_temp.prof('b_admin')).paused_until is null);

  -- ── Проба на паузе и при повторах списания: «ничего не спишется» не пишем ─
  foreach r in array array['t_pause', 't_retry', 't_nocard'] loop
    perform pg_temp.author(r);
    if r = 't_pause' then perform pg_temp.pause(r, 3); end if;
    if r = 't_pause' then perform pg_temp.age(r, expired, now() + interval '50 days');
    else update public.profiles set plan_expires_at = expired,
      recurring_inv_id = case when r = 't_retry' then 'mandate-t' end where user_id = pg_temp.id(r); end if;
    update public.profiles set trial_used = true, trial_source = 'manual', trial_started_at = now() - interval '1 hour',
      trial_ends_at = now() + interval '7 days' where user_id = pg_temp.id(r);
  end loop;
  perform pg_temp.check_('письмо о пробе только без карты', (select array_agg(p.name) from public.claim_service_letters() c
    join pg_temp.people p on p.id = c.user_id where c.letter = 'trial_started') = array['t_nocard']);

  -- ── Переход на год во время паузы ────────────────────────────────────────
  perform pg_temp.author('y');
  perform pg_temp.pause('y', 1);
  perform pg_temp.check_('год на паузе недоступен', public.schedule_annual_pro_renewal(pg_temp.id('y'),
    (pg_temp.prof('y')).plan_expires_at, 3490, null, 'v', 't', null, null) ->> 'status' = 'not_eligible');

  -- ── Админка: подаренные дни не приближают списание ───────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('y'),
    'app_metadata', json_build_object('role', 'admin'))::text, true);
  perform pg_temp.author('g_short');
  perform pg_temp.pause('g_short', 3);
  perform pg_temp.age('g_short', expired, now() + interval '50 days');
  perform public.extend_plan(pg_temp.id('g_short'), 7);
  perform pg_temp.check_('подарок сохранил паузу', (pg_temp.prof('g_short')).paused_until > now() + interval '49 days'
    and (pg_temp.prof('g_short')).plan_expires_at > now() + interval '6 days' and public.is_paid(pg_temp.id('g_short')));
  update public.profiles set plan_expires_at = expired, paused_for_expiry = expired where user_id = pg_temp.id('g_short');
  perform pg_temp.check_('после подарка до даты не списываем', not pg_temp.is_due('g_short'));
  perform pg_temp.author('g_long');
  perform pg_temp.pause('g_long', 1);
  perform public.extend_plan(pg_temp.id('g_long'), 90);
  perform pg_temp.check_('подарок длиннее паузы её снимает', (pg_temp.prof('g_long')).paused_until is null
    and (pg_temp.prof('g_long')).plan_expires_at > now() + interval '90 days');

  -- ── Админка: пауза — не отмена ───────────────────────────────────────────
  insert into public.cancellation_reasons (user_id, reason, plan)
  values (pg_temp.id('y'), 'other', 'pro_pause'), (pg_temp.id('y'), 'other', 'pro');
  perform pg_temp.check_('в причинах только отмена', (select sum((x ->> 'count')::int)
    from json_array_elements(public.get_admin_cancellations() -> 'by_reason') x where x ->> 'reason' = 'other') = 1);

  -- ── Админка: пауза после конца периода — не платящий ─────────────────────
  perform set_config('request.jwt.claims', '{"app_metadata":{"role":"admin"}}', true);
  declare
    before_ json := public.get_admin_revenue();
    after_  json;
  begin
    perform pg_temp.author('m');
    insert into public.payments (user_id, inv_id, plan, amount, source, paid_at, confirmed_at)
    values (pg_temp.id('m'), 'pause-mrr', 'pro', 399, 'checkout', now(), now());
    perform pg_temp.pause('m', 1);
    perform pg_temp.age('m', expired, now() + interval '20 days');
    after_ := public.get_admin_revenue();
    perform pg_temp.check_('MRR без паузы', after_ ->> 'mrr' = before_ ->> 'mrr' and after_ ->> 'pro_count' = before_ ->> 'pro_count');
  end;
end $$;

rollback;
