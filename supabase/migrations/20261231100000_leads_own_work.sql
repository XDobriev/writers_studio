-- G-32: в отчёте «Лиды» отличить импорт от правки и показать работу в другой день.
--
-- 1. private.author_edit_days: в какие дни автор менял текст своей книги. Ни текста, ни названий, ни числа правок.
--    Пишет триггер на UPDATE текста главы или свободной сцены: он видит и замену слова без прироста объёма,
--    и правки из офлайн-очереди. Повторная отправка новой строки не даёт (первичный ключ).
--    Вставка главы (импорт, архив, возврат из корзины) правкой не считается.
-- 2. get_admin_leads(): прежние поля без изменений, добавлены поля о своей книге. Администраторы исключены:
--    аккаунт владельца попадал в отчёт.
--
-- ROLLBACK:
--   вернуть get_admin_leads из 20261225100000_auto_pro_trial.sql, затем
--   drop trigger if exists trg_author_edit_day on public.chapters;
--   drop trigger if exists trg_author_edit_day on public.draft_scenes;
--   drop function if exists private.note_author_edit_day();
--   drop function if exists private.author_day(uuid, timestamptz);
--   drop table if exists private.author_edit_days;

create table private.author_edit_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  day     date not null,
  primary key (user_id, day)
);
alter table private.author_edit_days enable row level security;
revoke all on private.author_edit_days from public, anon, authenticated;

-- День автора по его часовому поясу (неизвестен — Москва). Начинается в 4 утра:
-- кто пишет с 23:30 до 00:30, не «вернулся на следующий день».
create function private.author_day(p_user uuid, p_at timestamptz)
returns date
language plpgsql stable
set search_path = ''
as $$
declare
  v_tz text := (select signup_source ->> 'tz' from public.profiles where user_id = p_user);
begin
  begin
    return (timezone(coalesce(v_tz, 'Europe/Moscow'), p_at) - interval '4 hours')::date;
  exception when invalid_parameter_value then
    -- Пояс прислал браузер: незнакомый базе не должен ничего сломать.
    return (timezone('Europe/Moscow', p_at) - interval '4 hours')::date;
  end;
end;
$$;

create function private.note_author_edit_day()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is not null and exists (
    select 1 from public.books where id = new.book_id and user_id = v_user and not is_sample
  ) then
    insert into private.author_edit_days (user_id, day)
    values (v_user, private.author_day(v_user, now()))
    on conflict do nothing;
  end if;
  return null;
exception when others then
  -- Учёт для отчёта не важнее текста: глава сохраняется в любом случае.
  raise warning 'author_edit_days: %', sqlerrm;
  return null;
end;
$$;

revoke all on function private.author_day(uuid, timestamptz) from public, anon, authenticated;
revoke all on function private.note_author_edit_day() from public, anon, authenticated;

create trigger trg_author_edit_day
  after update of content on public.chapters
  for each row when (new.content is distinct from old.content)
  execute function private.note_author_edit_day();

create trigger trg_author_edit_day
  after update of content on public.draft_scenes
  for each row when (new.content is distinct from old.content)
  execute function private.note_author_edit_day();

-- Прошлые дни: только правки с изменением числа слов, остальных база не хранила. Книги с соавторами пропущены:
-- их прогресс записан на владельца, и чью правку он считает, уже не узнать. День здесь календарный, а не с 4 утра.
insert into private.author_edit_days (user_id, day)
select distinct w.user_id, w.date
from public.writing_daily_progress w
join public.books b on b.id = w.book_id and b.user_id = w.user_id and not b.is_sample
where w.doc_kind in ('chapter', 'draft')
  and not exists (select 1 from public.book_collaborators c where c.book_id = w.book_id)
on conflict do nothing;

create or replace function public.get_admin_leads()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Access denied' using errcode = '42501';
  end if;

  return (
    select coalesce(json_agg(lead order by lead.created_at desc), '[]'::json)
    from (
      select
        u.id,
        u.email,
        u.created_at,
        p.signup_source,
        u.email_confirmed_at is not null as confirmed,
        own.words > 0 as has_text,
        own.words >= 500 and own.characters >= 2 as activated,
        exists (
          select 1
          from public.writing_snapshots s
          join public.books b on b.id = s.book_id
          where s.user_id = u.id
            and not b.is_sample
            and s.written_words > 0
            and s.date between timezone('Europe/Moscow', u.created_at)::date + 1
                           and timezone('Europe/Moscow', u.created_at)::date + 7
        ) as returned,
        p.trial_started_at is not null and p.trial_source is distinct from 'auto' as trial,
        p.trial_started_at is not null and p.trial_source is not distinct from 'auto' as trial_auto,
        exists (select 1 from public.payments pay where pay.user_id = u.id) as checkout,
        exists (select 1 from public.payments pay where pay.user_id = u.id and pay.confirmed_at is not null) as paid,
        -- Работа со своей рукописью. Дни считаются от первого действия: книга или первая правка.
        own.books > 0 as own_book,
        own.imported,
        edits.first_day is not null as edited,
        own.characters > 0 as has_hero,
        own.linked,
        exists (select 1 from private.author_edit_days d where d.user_id = u.id and d.day = start.day + 1) as back_next_day,
        exists (select 1 from private.author_edit_days d where d.user_id = u.id and d.day between start.day + 1 and start.day + 7) as back_week,
        exists (select 1 from private.author_edit_days d where d.user_id = u.id and d.day > start.day + 7) as back_later,
        private.author_day(u.id, now()) - start.day as days_since_start
      from public.profiles p
      join auth.users u on u.id = p.user_id
      cross join lateral (
        select
          count(*) as books,
          min(b.created_at) as first_book_at,
          coalesce(sum(b.words), 0) as words,
          coalesce(bool_or(b.imported_words > 0), false) as imported,
          coalesce(sum((select count(*) from public.characters c where c.book_id = b.id)), 0) as characters,
          coalesce(bool_or(exists (select 1 from public.character_relationships r where r.book_id = b.id)), false) as linked
        from public.books b
        where b.user_id = u.id and not b.is_sample
      ) own
      cross join lateral (
        select min(d.day) as first_day from private.author_edit_days d where d.user_id = u.id
      ) edits
      cross join lateral (
        select least(private.author_day(u.id, own.first_book_at), edits.first_day) as day
      ) start
      where not coalesce(p.is_test, false)
        and coalesce(u.raw_app_meta_data ->> 'role', '') <> 'admin'
    ) lead
  );
end;
$$;

revoke all on function public.get_admin_leads() from public, anon;
grant execute on function public.get_admin_leads() to authenticated;
