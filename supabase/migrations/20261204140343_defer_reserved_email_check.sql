-- Auth admin.createUser записывает app_metadata после INSERT, в той же транзакции.
CREATE OR REPLACE FUNCTION public.guard_reserved_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_email text := lower(NEW.email);
  v_app jsonb := NEW.raw_app_meta_data;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- У отложенного триггера NEW содержит данные момента INSERT.
    SELECT lower(u.email), u.raw_app_meta_data INTO v_email, v_app
      FROM auth.users u WHERE u.id = NEW.id;
  ELSIF NEW.email IS NOT DISTINCT FROM OLD.email THEN
    RETURN NEW;
  END IF;

  IF v_email IS NULL OR v_email !~ '\.local$' THEN
    RETURN NEW;
  END IF;
  IF v_email = 'tg-' || (v_app ->> 'telegram_id') || '@telegram.local'
     OR v_email = 'vk-' || (v_app ->> 'vk_id') || '@vk.local' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'reserved_email_domain' USING ERRCODE = 'P0001';
END;
$$;

CREATE OR REPLACE TRIGGER on_auth_user_reserved_email
  BEFORE UPDATE OF email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_email();

CREATE CONSTRAINT TRIGGER on_auth_user_reserved_email_insert
  AFTER INSERT ON auth.users
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.email ~* '\.local$')
  EXECUTE FUNCTION public.guard_reserved_email();
