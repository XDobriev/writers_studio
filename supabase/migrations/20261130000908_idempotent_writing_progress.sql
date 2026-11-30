-- Both autosave and pagehide can deliver the same edit. A receipt and its delta
-- commit together. Older clients keep calling the original five-argument RPC.
create schema if not exists private;

create table private.writing_progress_receipts (
  book_id uuid not null references public.books(id) on delete cascade,
  date date not null,
  operation_id uuid not null,
  primary key (book_id, date, operation_id)
);
alter table private.writing_progress_receipts enable row level security;
revoke all on private.writing_progress_receipts from public, anon, authenticated;

create function public.record_writing_progress_once(
  p_book_id uuid, p_date date, p_doc_kind text, p_doc_id uuid, p_delta integer, p_operation_id uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_delta integer := p_delta;
begin
  if not exists (select 1 from public.books where id = p_book_id and user_id = auth.uid()) then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if p_operation_id is null or p_date is null then
    raise exception 'operation id and date required' using errcode = '22023';
  end if;

  -- The original RPC accepts dates up to two days back. Expire receipts only
  -- after even a fresh submission for that day would be rejected.
  delete from private.writing_progress_receipts
    where book_id = p_book_id and date < current_date - 2;
  insert into private.writing_progress_receipts (book_id, date, operation_id)
    values (p_book_id, p_date, p_operation_id)
    on conflict do nothing;
  if not found then
    v_delta := 0;
  end if;

  -- The existing RPC checks document ownership on both paths, validates the date,
  -- and returns the current day's total when the delta is zero.
  return public.record_writing_progress(p_book_id, p_date, p_doc_kind, p_doc_id, v_delta);
end;
$$;

revoke all on function public.record_writing_progress_once(uuid, date, text, uuid, integer, uuid) from public, anon;
grant execute on function public.record_writing_progress_once(uuid, date, text, uuid, integer, uuid) to authenticated;
