-- Вторая оплата Lifetime (две ссылки, открытые до первой оплаты) не тратит слот и ждёт возврата.
-- Запускать в изолированном окружении.
begin;

do $$
declare
  u uuid := gen_random_uuid();
  r jsonb;
begin
  insert into auth.users (id, email) values (u, 'u-' || u || '@example.test');
  insert into public.profiles (user_id) values (u) on conflict (user_id) do nothing;
  insert into public.app_settings (key, value) values ('lifetime_slots_remaining', '1')
    on conflict (key) do update set value = '1';

  r := public.activate_payment('first-' || u, u, 'lifetime', 4990);
  if r->>'status' <> 'activated' then raise exception 'first payment: %', r; end if;

  -- слотов уже нет: вторая оплата того же человека не должна считаться «продано сверх лимита»
  r := public.activate_payment('second-' || u, u, 'lifetime', 4990);
  if r->>'status' <> 'lifetime_kept' then raise exception 'second payment: %', r; end if;
  if exists (select 1 from public.admin_audit_log where target_user_id = u and action = 'lifetime_oversold') then
    raise exception 'second payment counted as oversold';
  end if;
  if not (select manual_refund_required from public.payments where inv_id = 'second-' || u) then
    raise exception 'second payment is not marked for refund';
  end if;
  if (select manual_refund_required from public.payments where inv_id = 'first-' || u) then
    raise exception 'first payment marked for refund';
  end if;
  if (select plan from public.profiles where user_id = u) <> 'lifetime' then raise exception 'lifetime lost'; end if;

  -- повторная доставка того же уведомления
  r := public.activate_payment('second-' || u, u, 'lifetime', 4990);
  if r->>'status' <> 'duplicate' then raise exception 'redelivery: %', r; end if;

  -- возврат лишнего платежа Lifetime не отнимает
  update public.payments set refunded_at = now() where inv_id = 'second-' || u;
  perform public.apply_refund((select id from public.payments where inv_id = 'second-' || u), 'manual');
  if (select plan from public.profiles where user_id = u) <> 'lifetime' then raise exception 'refund removed lifetime'; end if;

  -- слот второй раз не тратится, когда он есть
  update public.app_settings set value = '3' where key = 'lifetime_slots_remaining';
  r := public.activate_payment('third-' || u, u, 'lifetime', 4990);
  if r->>'status' <> 'lifetime_kept' then raise exception 'third payment: %', r; end if;
  if (select value from public.app_settings where key = 'lifetime_slots_remaining') <> '3' then
    raise exception 'slot consumed by a repeat payment';
  end if;
end $$;

rollback;
