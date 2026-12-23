-- Админские RPC доступны приложению: /admin вызывает их под ролью authenticated,
-- а чужих отсекает is_admin() внутри функции. Проверка 20261224120000_admin_rpc_grants.sql.
-- Запускать в изолированном окружении.
begin;

do $$
declare
  f record;
  total int := 0;
begin
  for f in
    select p.oid, p.oid::regprocedure::text as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and (p.proname like 'get\_admin\_%' or p.proname in
        ('set_feature_flag', 'set_lifetime_slots', 'set_user_plan', 'set_user_test', 'suspend_user', 'extend_plan'))
  loop
    total := total + 1;
    if not has_function_privilege('authenticated', f.oid, 'execute') then
      raise exception 'админ не может вызвать %', f.sig;
    end if;
    if has_function_privilege('anon', f.oid, 'execute') then
      raise exception 'анониму доступна %', f.sig;
    end if;
  end loop;
  if total < 17 then
    raise exception 'найдено только % админских функций', total;
  end if;
end $$;

-- Права на месте, а пускает по-прежнему только админа.
do $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.get_admin_stats();
    raise exception 'обычный пользователь получил статистику';
  exception when insufficient_privilege then
    if sqlerrm <> 'Access denied' then raise; end if;
  end;

  perform set_config('request.jwt.claims',
    json_build_object('sub', gen_random_uuid(), 'role', 'authenticated',
      'app_metadata', json_build_object('role', 'admin'))::text, true);
  perform public.get_admin_stats();
  reset role;
end $$;

rollback;
