CREATE OR REPLACE FUNCTION public.get_admin_user_detail(target_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result jsonb;
  v_today date := timezone('Europe/Moscow', now())::date;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'email', u.email,
    'created_at', u.created_at,
    'last_sign_in_at', u.last_sign_in_at,
    'writing_activity', COALESCE((
      SELECT jsonb_agg(to_jsonb(day) ORDER BY day.date DESC)
      FROM (
        SELECT s.date, sum(s.written_words) AS written_words
        FROM public.writing_snapshots s
        WHERE s.user_id = u.id
          AND s.date BETWEEN v_today - 29 AND v_today
          AND s.written_words > 0
        GROUP BY s.date
      ) day
    ), '[]'::jsonb),
    'books', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id',             b.id,
        'title',          b.title,
        'chapters_count', (SELECT count(*) FROM public.chapters c WHERE c.book_id = b.id),
        'words_total',    COALESCE((SELECT sum(c.words) FROM public.chapters c WHERE c.book_id = b.id), 0)
      ) ORDER BY b.created_at DESC)
      FROM public.books b WHERE b.user_id = u.id
    ), '[]'::jsonb),
    'plan_history', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'action',     l.action,
        'payload',    l.payload,
        'created_at', l.created_at
      ) ORDER BY l.created_at DESC)
      FROM public.admin_audit_log l WHERE l.target_user_id = u.id
    ), '[]'::jsonb)
  ) INTO v_result
  FROM auth.users u WHERE u.id = target_user_id;

  RETURN v_result;
END;
$$;

-- The admin SPA calls this RPC as authenticated. is_admin() checks the server-issued role.
REVOKE ALL ON FUNCTION public.get_admin_user_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_user_detail(uuid) TO authenticated;
