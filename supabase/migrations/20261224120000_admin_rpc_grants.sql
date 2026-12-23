-- /admin вызывает эти функции из браузера под ролью authenticated, чужих отсекает
-- проверка is_admin() в самой функции. Миграция 20261102000000 отзывает это право
-- в расчёте на серверную прокси, которой нет, и в боевой базе не применялась:
-- там права на месте, а на базе из миграций /admin отвечал 403.
-- Для боевой базы повторный GRANT ничего не меняет.
GRANT EXECUTE ON FUNCTION
  public.get_admin_stats(),
  public.get_admin_users(),
  public.get_admin_user_detail(uuid),
  public.get_admin_revenue(),
  public.get_admin_audit_log(),
  public.get_admin_cancellations(),
  public.get_admin_dau_trend(),
  public.get_admin_retention(),
  public.get_admin_anomalies(),
  public.get_admin_activation_funnel(),
  public.set_feature_flag(text, boolean),
  public.set_lifetime_slots(integer),
  public.set_user_plan(uuid, text),
  public.set_user_test(uuid, boolean),
  public.suspend_user(uuid, boolean),
  public.extend_plan(uuid, integer)
TO authenticated;
