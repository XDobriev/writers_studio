-- Проверка 20261231120000_admin_plan_safety.sql (L-44, L-45, D-31): ручная смена плана и подарочные дни в админке
-- не возвращают списания, не урезают бессрочный доступ и не отменяют переход на год.
-- Запускать в изолированном окружении (npm run db:replay).
begin;

create temp table gift_people (name text primary key, id uuid);

create function pg_temp.author(p_name text, p_plan text default 'free', p_expiry timestamptz default null, p_mandate boolean default false)
returns uuid language plpgsql as $$
declare u uuid := gen_random_uuid();
begin
  insert into auth.users (id, email, email_confirmed_at, created_at)
  values (u, p_name || '-' || u || '@example.test', now(), now() - interval '90 days');
  update public.profiles set plan = p_plan, plan_interval = 'monthly', plan_expires_at = p_expiry,
    recurring_inv_id = case when p_mandate then 'mandate-' || p_name end where user_id = u;
  insert into pg_temp.gift_people values (p_name, u);
  return u;
end $$;
create function pg_temp.id(p_name text) returns uuid language sql as $$ select id from pg_temp.gift_people where name = p_name $$;
create function pg_temp.prof(p_name text) returns public.profiles language sql as $$
  select p.* from public.profiles p where p.user_id = pg_temp.id(p_name)
$$;
-- Конец периода наступил: проходят ли оба шага биллинга.
create function pg_temp.would_charge(p_name text) returns boolean language plpgsql as $$
begin
  update public.profiles set plan_expires_at = now() - interval '1 hour' where user_id = pg_temp.id(p_name);
  return exists (select 1 from public.get_billing_due() where user_id = pg_temp.id(p_name))
    or public.claim_billing_attempt(pg_temp.id(p_name), (pg_temp.prof(p_name)).plan_expires_at) is not null;
end $$;
create function pg_temp.gift_error(p_name text) returns text language plpgsql as $$
begin
  perform public.extend_plan(pg_temp.id(p_name), 7);
  return null;
exception when others then return sqlstate;
end $$;
create function pg_temp.check_(p_case text, p_ok boolean) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'админка, план: %', p_case; end if;
end $$;

do $$
declare
  n text;
  in_10 timestamptz := now() + interval '10 days';
begin
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(),
    'app_metadata', json_build_object('role', 'admin'))::text, true);

  -- ── L-44: после ручной смены плана старая карта больше не списывает ───────
  perform pg_temp.author('plain', 'pro', in_10, true);
  perform pg_temp.author('cancelled', 'pro', in_10, true);
  update public.profiles set cancel_at_period_end = true where user_id = pg_temp.id('cancelled');
  perform pg_temp.author('paused', 'pro', in_10, true);
  perform public.set_subscription_pause(pg_temp.id('paused'), 1);
  perform pg_temp.author('retrying', 'pro', now() - interval '1 day', true);
  update public.profiles set last_billed_expiry = plan_expires_at, billing_attempts = 2,
    last_billed_at = now() - interval '1 day' where user_id = pg_temp.id('retrying');
  foreach n in array array['plain', 'cancelled', 'paused', 'retrying'] loop
    perform public.set_user_plan(pg_temp.id(n), 'free');
    perform public.set_user_plan(pg_temp.id(n), 'free'); -- повтор ничего не меняет
    perform public.extend_plan(pg_temp.id(n), 7);
    perform pg_temp.check_(n || ': подарок выдан', public.is_paid(pg_temp.id(n)));
    perform pg_temp.check_(n || ': подарок не списывает', not pg_temp.would_charge(n));
    perform pg_temp.check_(n || ': следов цикла нет', (pg_temp.prof(n)).billing_attempts = 0
      and (pg_temp.prof(n)).recurring_inv_id is null and not (pg_temp.prof(n)).cancel_at_period_end);
  end loop;
  perform pg_temp.check_('в журнале видно, что автопродление снято', exists (
    select 1 from public.admin_audit_log where target_user_id = pg_temp.id('plain') and action = 'set_plan'
      and payload ->> 'new_plan' = 'free' and (payload ->> 'renewal_stopped')::boolean));

  -- План сняли до этой миграции: карта осталась привязанной к Free.
  perform pg_temp.author('legacy', 'free', null, true);
  update public.profiles set billing_attempts = 2, last_billed_at = now() where user_id = pg_temp.id('legacy');
  perform public.extend_plan(pg_temp.id('legacy'), 7);
  perform pg_temp.check_('Free со старой картой: подарок не списывает', not pg_temp.would_charge('legacy'));
  perform pg_temp.check_('Free со старой картой: следов цикла нет', (pg_temp.prof('legacy')).billing_attempts = 0);

  perform pg_temp.author('back', 'pro', in_10, true);
  perform public.set_user_plan(pg_temp.id('back'), 'free');
  perform public.set_user_plan(pg_temp.id('back'), 'pro');
  perform pg_temp.check_('возврат Pro вручную не списывает', not pg_temp.would_charge('back'));

  -- Lifetime вручную поверх подписки: как при покупке Lifetime, карта отвязана.
  perform pg_temp.author('to_life', 'pro', in_10, true);
  perform public.set_user_plan(pg_temp.id('to_life'), 'lifetime');
  perform pg_temp.check_('Lifetime вручную снимает автопродление', (pg_temp.prof('to_life')).recurring_inv_id is null);

  -- Новая оплата с автопродлением после всего этого работает как обычно.
  insert into public.payments (user_id, inv_id, plan, amount, source, recurring)
  values (pg_temp.id('plain'), 'gift-new', 'pro', 399, 'checkout', true);
  perform public.activate_payment('gift-new', pg_temp.id('plain'), 'pro', 399);
  perform pg_temp.check_('новая подписка продлевается', pg_temp.would_charge('plain'));

  -- ── Обычная подписка: подарок отодвигает списание, но не отменяет его ─────
  perform pg_temp.author('sub', 'pro', in_10, true);
  perform public.extend_plan(pg_temp.id('sub'), 7);
  perform pg_temp.check_('дни прибавлены к концу периода', (pg_temp.prof('sub')).plan_expires_at = in_10 + interval '7 days');
  perform pg_temp.check_('автопродление осталось', pg_temp.would_charge('sub'));

  -- ── L-45: бессрочный доступ подарком не урезается ─────────────────────────
  perform pg_temp.author('life', 'lifetime');
  perform pg_temp.author('endless', 'pro');
  perform pg_temp.check_('Lifetime: отказ', pg_temp.gift_error('life') = '22023');
  perform pg_temp.check_('бессрочный Pro: отказ', pg_temp.gift_error('endless') = '22023');
  perform pg_temp.check_('Lifetime не тронут', (pg_temp.prof('life')).plan = 'lifetime' and (pg_temp.prof('life')).plan_expires_at is null);
  perform pg_temp.check_('бессрочный Pro не тронут', (pg_temp.prof('endless')).plan = 'pro' and (pg_temp.prof('endless')).plan_expires_at is null);

  perform pg_temp.author('free');
  perform pg_temp.author('expired', 'pro', now() - interval '40 days');
  perform public.extend_plan(pg_temp.id('free'), 7);
  perform public.extend_plan(pg_temp.id('expired'), 7);
  perform pg_temp.check_('Free: 7 дней от сегодня', (pg_temp.prof('free')).plan = 'pro'
    and (pg_temp.prof('free')).plan_expires_at = now() + interval '7 days');
  perform pg_temp.check_('истёкший Pro: 7 дней от сегодня', (pg_temp.prof('expired')).plan_expires_at = now() + interval '7 days');

  -- ── D-31: назначенный переход на год подарок не отменяет ──────────────────
  perform pg_temp.author('annual', 'pro', in_10, true);
  update public.profiles set annual_renewal_at = in_10, annual_renewal_amount = 3490 where user_id = pg_temp.id('annual');
  perform pg_temp.check_('переход на год: отказ', pg_temp.gift_error('annual') = '22023');
  perform pg_temp.check_('дата и сумма перехода прежние', (pg_temp.prof('annual')).annual_renewal_at = in_10
    and (pg_temp.prof('annual')).annual_renewal_amount = 3490 and (pg_temp.prof('annual')).plan_expires_at = in_10);

  -- ── Нет такого пользователя и не админ ────────────────────────────────────
  begin
    perform public.extend_plan(gen_random_uuid(), 7);
    perform pg_temp.check_('подарок никому', false);
  exception when no_data_found then null;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('free'))::text, true);
  perform pg_temp.check_('не админ дни не выдаёт', pg_temp.gift_error('free') = '42501');
end $$;

rollback;
