-- Демо-роман не занимает бесплатный слот книги (B-11).
-- Клиент всегда обещал это в интерфейсе, а триггер лимита считал все книги: после демо
-- свою книгу было не создать. Признак ставится при вставке и дальше не меняется, поэтому
-- на Free у пользователя не больше одной своей книги и одной демо.

alter table public.books add column if not exists is_sample boolean not null default false;

-- Уже заведённые демо-книги: по одной на пользователя, самая ранняя. Дату изменения не двигаем,
-- чтобы не переупорядочить полку.
alter table public.books disable trigger books_touch_updated_at;

update public.books b set is_sample = true
from (
  select distinct on (user_id) id
  from public.books
  where 'Демо-книга' = any (genres)
     or (title = 'Город, которого нет' and author = 'Анна Корвин')
  order by user_id, created_at
) s
where b.id = s.id;

alter table public.books enable trigger books_touch_updated_at;

create or replace function public.keep_book_sample_flag()
returns trigger
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
begin
  if NEW.is_sample is distinct from OLD.is_sample then
    raise exception 'is_sample_immutable' using errcode = 'P0001';
  end if;
  return NEW;
end;
$function$;

drop trigger if exists books_keep_sample_flag on public.books;
create trigger books_keep_sample_flag
  before update of is_sample on public.books
  for each row execute function public.keep_book_sample_flag();

-- Прежняя версия из 20261206190000_book_collaborators.sql; изменён только подсчёт книг.
create or replace function public.enforce_free_plan_limits()
returns trigger
language plpgsql security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_count integer;
  v_limit integer;
  v_payer uuid;
begin
  if TG_TABLE_NAME = 'books' then
    v_payer := NEW.user_id;
  else
    select b.user_id into v_payer from public.books b where b.id = NEW.book_id;
    v_payer := coalesce(v_payer, NEW.user_id);
  end if;

  if public.is_paid(v_payer) then
    return NEW;
  end if;

  if TG_TABLE_NAME = 'books' then
    perform pg_advisory_xact_lock(hashtext('plan_limit:books:' || NEW.user_id::text));
    -- свои книги и демо считаются раздельно
    select count(*) into v_count from public.books
      where user_id = NEW.user_id and is_sample = NEW.is_sample;
    v_limit := 1;
  elsif TG_TABLE_NAME = 'characters' then
    perform pg_advisory_xact_lock(hashtext('plan_limit:characters:' || NEW.book_id::text));
    select count(*) into v_count from public.characters where book_id = NEW.book_id;
    v_limit := 3;
  elsif TG_TABLE_NAME = 'timeline_events' then
    perform pg_advisory_xact_lock(hashtext('plan_limit:timeline:' || NEW.book_id::text));
    select count(*) into v_count from public.timeline_events where book_id = NEW.book_id;
    v_limit := 10;
  else
    return NEW;
  end if;

  if v_count >= v_limit then
    raise exception 'plan_limit' using errcode = 'P0001', detail = TG_TABLE_NAME, hint = 'upgrade';
  end if;
  return NEW;
end;
$function$;
