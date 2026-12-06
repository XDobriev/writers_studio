-- F-1: автоочистка приглашений соавторов (ПДн приглашённых людей).
-- Непринятые приглашения удаляются через 30 дней после истечения срока (7 дней действия + 30 = 37 дней
-- с момента создания); у принятых адрес больше не нужен и обнуляется.
-- Расписание: ежедневно 03:30 UTC. Без pg_cron (локальная проверка) задание пропускается.
--
-- ROLLBACK:
--   select cron.unschedule('book-invitations-cleanup');
--   drop function if exists private.cleanup_book_invitations();

create or replace function private.cleanup_book_invitations()
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.book_invitations
   where accepted_at is null
     and expires_at < now() - interval '30 days';

  update public.book_invitations
     set email = null
   where accepted_at is not null
     and email is not null;
end;
$$;

revoke all on function private.cleanup_book_invitations() from public, anon, authenticated;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'book-invitations-cleanup',
      '30 3 * * *',
      $job$select private.cleanup_book_invitations()$job$
    );
  else
    raise notice 'pg_cron not installed — book invitations cleanup not scheduled';
  end if;
end
$cron$;
