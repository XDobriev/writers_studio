-- T-21: окно запусков billing-scheduler каждые 15 минут с 06:00 до 11:45 UTC (09:00–14:45 МСК).
-- Один запуск ограничивается по числу списаний (20) и времени (60 с), остаток забирают
-- следующие запуски в этом же дневном окне (24 запуска в сутки).
--
-- ROLLBACK:
--   select cron.schedule(
--     'billing-scheduler-daily',
--     '0 6 * * *',
--     $job$select public.invoke_edge_function('billing-scheduler', 'scheduler_secret')$job$
--   );

DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    PERFORM cron.unschedule(jobid)
      FROM cron.job
     WHERE jobname = 'billing-scheduler-daily';

    PERFORM cron.schedule(
      'billing-scheduler-daily',
      '*/15 6-11 * * *',
      $job$select public.invoke_edge_function('billing-scheduler', 'scheduler_secret')$job$
    );
  ELSE
    RAISE NOTICE 'pg_cron/pg_net not installed — billing-scheduler cron window not updated';
  END IF;
END
$cron$;
