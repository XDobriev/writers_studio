begin;

do $$
declare
  email_signup jsonb := '{"user":{"email":"author@example.test","app_metadata":{"provider":"email"}}}';
  rejected jsonb := '{"error":{"http_code":403,"message":"Регистрация временно закрыта"}}';
  response jsonb;
  app_role text;
begin
  if to_regprocedure('public.guard_email_registration(jsonb)') is null then
    raise exception 'email registration has no server-side hook';
  end if;

  insert into public.feature_flags (key, enabled) values ('registration_open', false)
  on conflict (key) do update set enabled = excluded.enabled;

  set local role supabase_auth_admin;
  response := public.guard_email_registration(email_signup);
  if response is distinct from rejected then
    raise exception 'closed email registration was not rejected: %', response;
  end if;
  response := public.guard_email_registration(
    '{"user":{"email":"tg-123@telegram.local","app_metadata":{"provider":"email"},"user_metadata":{"telegram_id":123}}}'
  );
  if response is distinct from rejected then
    raise exception 'client metadata changed the registration decision: %', response;
  end if;
  response := public.guard_email_registration(
    '{"user":{"email":"author@example.test","app_metadata":{"provider":"email","telegram_id":123,"vk_id":456}}}'
  );
  if response is distinct from rejected then
    raise exception 'trusted metadata without a matching address changed the decision: %', response;
  end if;
  response := public.guard_email_registration(
    '{"user":{"email":"tg-123@telegram.local","app_metadata":{"provider":"email","telegram_id":123}}}'
  );
  if response is distinct from '{}'::jsonb then
    raise exception 'trusted Telegram account was rejected: %', response;
  end if;
  response := public.guard_email_registration(
    '{"user":{"email":"vk-456@vk.local","app_metadata":{"provider":"email","vk_id":456}}}'
  );
  if response is distinct from '{}'::jsonb then
    raise exception 'trusted VK account was rejected: %', response;
  end if;
  reset role;

  update public.feature_flags set enabled = true where key = 'registration_open';
  set local role supabase_auth_admin;
  response := public.guard_email_registration(email_signup);
  if response is distinct from '{}'::jsonb then
    raise exception 'open email registration was rejected: %', response;
  end if;
  reset role;

  delete from public.feature_flags where key = 'registration_open';
  set local role supabase_auth_admin;
  response := public.guard_email_registration(email_signup);
  reset role;
  if response is distinct from '{}'::jsonb then
    raise exception 'missing flag should leave registration open: %', response;
  end if;

  foreach app_role in array array['anon', 'authenticated', 'service_role'] loop
    if has_function_privilege(app_role, 'public.guard_email_registration(jsonb)', 'execute') then
      raise exception 'unexpected hook access for %', app_role;
    end if;
  end loop;
end;
$$;

rollback;
