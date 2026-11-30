BEGIN;

DO $$
DECLARE
  who uuid := 'a1000000-0000-4000-8000-000000000004';
  started_at timestamptz := clock_timestamp();
  invoices text[];
  batch text[];
BEGIN
  INSERT INTO auth.users(id, email) VALUES (who, 'reconciliation-pages@example.test');
  INSERT INTO payments(user_id, inv_id, source, plan, amount, for_expiry, paid_at)
    SELECT who, (99000100 + n)::text, 'recurring', 'pro', 399,
      now() - interval '2 days', now() - interval '2 days'
    FROM generate_series(1, 57) n;
  -- This invoice has already been visited in this run.
  UPDATE payments SET recurring_checked_at = started_at WHERE inv_id = '99000157';

  FOR i IN 1..11 LOOP
    SELECT COALESCE(array_agg(inv_id), ARRAY[]::text[]) INTO batch
      FROM claim_recurring_reconciliation_page(started_at);
    IF cardinality(batch) IS DISTINCT FROM (CASE WHEN i < 10 THEN 6 WHEN i = 10 THEN 2 ELSE 0 END) THEN
      RAISE EXCEPTION 'unexpected page % size: %', i, cardinality(batch);
    END IF;
    IF invoices && batch THEN RAISE EXCEPTION 'an invoice was visited twice'; END IF;
    invoices := array_cat(invoices, batch);
  END LOOP;

  -- Pending invoices are eligible again on a later run.
  SELECT array_agg(inv_id) INTO batch FROM claim_recurring_reconciliation_page(clock_timestamp() + interval '1 hour');
  IF cardinality(batch) IS DISTINCT FROM 6 THEN RAISE EXCEPTION 'pending invoices were not retried'; END IF;
END;
$$;

ROLLBACK;
