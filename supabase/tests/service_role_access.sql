-- Edge Functions ходят в БД под service_role: ей нужны все таблицы, последовательности
-- и функции public, включая будущие. Проверка 20261224140000_service_role_grants.sql.
-- Запускать в изолированном окружении.
begin;

-- Объект из следующей миграции: права должны появиться без отдельного GRANT.
set local role postgres;
create table public.service_role_probe (id bigserial primary key);
create function public.service_role_probe_fn() returns int language sql as 'select 1';
reset role;

do $$
declare
  missing text;
begin
  select string_agg(format('%s (%s)', c.relname, p.priv), ', ' order by c.relname, p.priv) into missing
  from pg_class c cross join unnest(array['select', 'insert', 'update', 'delete']) as p(priv)
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
    and not has_table_privilege('service_role', c.oid, p.priv);
  if missing is not null then
    raise exception 'service_role без прав на таблицы: %', missing;
  end if;

  select string_agg(c.relname, ', ' order by c.relname) into missing
  from pg_class c
  where c.relnamespace = 'public'::regnamespace
    -- case: иначе проверка может вызваться и для таблиц и упасть.
    and case when c.relkind = 'S' then not has_sequence_privilege('service_role', c.oid, 'usage') end;
  if missing is not null then
    raise exception 'service_role без прав на последовательности: %', missing;
  end if;

  -- guard_email_registration вызывает только сам Auth (supabase_auth_admin).
  select string_agg(p.oid::regprocedure::text, ', ' order by p.proname) into missing
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname <> 'guard_email_registration'
    and not has_function_privilege('service_role', p.oid, 'execute');
  if missing is not null then
    raise exception 'service_role не может вызвать: %', missing;
  end if;

  if has_function_privilege('service_role', 'public.guard_email_registration(jsonb)', 'execute') then
    raise exception 'guard_email_registration доступна service_role';
  end if;
end $$;

-- Не только права в каталоге: запись и чтение под самой ролью.
set local role service_role;
insert into public.service_role_probe default values;
select count(*) from public.profiles;
reset role;

rollback;
