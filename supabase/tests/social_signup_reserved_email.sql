begin;

do $$
declare
  telegram_user uuid := gen_random_uuid();
  vk_user uuid := gen_random_uuid();
  email_user uuid := gen_random_uuid();
begin
  -- Supabase Auth вставляет пользователя, затем обновляет app_metadata в той же транзакции.
  insert into auth.users (id, email, raw_app_meta_data)
  values
    (telegram_user, 'tg-726301@telegram.local', '{"provider":"email"}'),
    (vk_user, 'vk-726302@vk.local', '{"provider":"email"}');

  update auth.users set raw_app_meta_data = '{"telegram_id":726301}' where id = telegram_user;
  update auth.users set raw_app_meta_data = '{"vk_id":726302}' where id = vk_user;
  set constraints all immediate;
  set constraints all deferred;

  begin
    insert into auth.users (id, email, raw_user_meta_data)
    values (gen_random_uuid(), 'tg-726303@telegram.local', '{"telegram_id":726303}');
    set constraints all immediate;
    raise exception 'reserved address was accepted with client metadata';
  exception when raise_exception then
    if sqlerrm <> 'reserved_email_domain' then
      raise;
    end if;
  end;

  begin
    insert into auth.users (id, email, raw_app_meta_data)
    values (gen_random_uuid(), 'vk-726304@vk.local', '{"vk_id":726305}');
    set constraints all immediate;
    raise exception 'reserved address was accepted with a mismatched provider ID';
  exception when raise_exception then
    if sqlerrm <> 'reserved_email_domain' then
      raise;
    end if;
  end;

  insert into auth.users (id, email) values (email_user, 'author-726306@example.test');
  begin
    update auth.users set email = 'tg-726306@telegram.local' where id = email_user;
    raise exception 'email update accepted a reserved address';
  exception when raise_exception then
    if sqlerrm <> 'reserved_email_domain' then
      raise;
    end if;
  end;
end;
$$;

rollback;
