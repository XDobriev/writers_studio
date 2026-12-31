-- Проверка 20261205233428_pd_consent_record.sql, 20261206130000_pd_consent_known_revisions.sql
-- и 20261208200000_pd_consent_revision_speller.sql. Запускать в изолированном окружении.
begin;

do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  d uuid := gen_random_uuid();
  e uuid := gen_random_uuid();
  f uuid := gen_random_uuid();
  p record;
begin
  insert into auth.users (id, email, raw_user_meta_data)
  values (a, 'a-' || a || '@example.test', '{"pd_consent_revision":"2026-12-05"}');
  select * into p from public.profiles where user_id = a;
  if p.pd_consent_revision is distinct from '2026-12-05' or p.pd_consent_at is null then
    raise exception 'consent was not recorded: %', p;
  end if;

  insert into auth.users (id, email, raw_user_meta_data) values (b, 'b-' || b || '@example.test', '{}');
  select * into p from public.profiles where user_id = b;
  if p.pd_consent_revision is not null or p.pd_consent_at is not null then
    raise exception 'consent was recorded without a revision: %', p;
  end if;

  insert into auth.users (id, email, raw_user_meta_data)
  values (c, 'c-' || c || '@example.test', '{"pd_consent_revision":"yes"}');
  select * into p from public.profiles where user_id = c;
  if p.pd_consent_revision is not null or p.pd_consent_at is not null then
    raise exception 'malformed revision was recorded: %', p;
  end if;

  insert into auth.users (id, email, raw_user_meta_data)
  values (d, 'd-' || d || '@example.test', '{"pd_consent_revision":"2099-01-01"}');
  select * into p from public.profiles where user_id = d;
  if p.pd_consent_revision is not null or p.pd_consent_at is not null then
    raise exception 'unknown revision was recorded: %', p;
  end if;

  insert into auth.users (id, email, raw_user_meta_data)
  values (e, 'e-' || e || '@example.test', '{"pd_consent_revision":"2026-12-08"}');
  select * into p from public.profiles where user_id = e;
  if p.pd_consent_revision is distinct from '2026-12-08' or p.pd_consent_at is null then
    raise exception 'consent with the current revision was not recorded: %', p;
  end if;

  insert into auth.users (id, email, raw_user_meta_data)
  values (f, 'f-' || f || '@example.test', '{"pd_consent_revision":"2026-12-31"}');
  select * into p from public.profiles where user_id = f;
  if p.pd_consent_revision is distinct from '2026-12-31' or p.pd_consent_at is null then
    raise exception 'current consent revision was not recorded: %', p;
  end if;

  if has_column_privilege('authenticated', 'public.profiles', 'pd_consent_at', 'UPDATE')
     or has_column_privilege('authenticated', 'public.profiles', 'pd_consent_revision', 'UPDATE') then
    raise exception 'user can rewrite their consent record';
  end if;
end $$;

rollback;
