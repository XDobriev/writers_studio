-- L-14: хранение автокопий — по тарифу владельца книги, а не автора снимка.
--
-- Было: is_paid(NEW.user_id). С соавторами (20261206190000) user_id снимка — тот, кто
-- сохранял: автоснимок бесплатного редактора обрезал историю платного владельца до 10 копий,
-- а платный редактор давал бесплатному владельцу хранение платного.
--
-- Сроки и числа хранения не меняются. Миграция сама ничего не удаляет: чистка идёт
-- только при следующем автоснимке главы.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/chapter_versions_retention.sql.
--
-- ROLLBACK: выполнить заново CREATE OR REPLACE FUNCTION public.prune_chapter_versions()
-- из 20261022000500_chapter_versions_retention.sql.

create or replace function public.prune_chapter_versions()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_owner uuid;
begin
  if new.label is not null then
    return null;
  end if;

  -- strict: если владелец не найден, вставка снимка падает с ошибкой, а не чистит главу по
  -- бесплатному правилу (is_paid(null) = false). При действующих FK такого не бывает.
  select b.user_id into strict v_owner
    from public.chapters c
    join public.books b on b.id = c.book_id
   where c.id = new.chapter_id;

  if public.is_paid(v_owner) then
    delete from public.chapter_versions
     where chapter_id = new.chapter_id
       and label is null
       and created_at < now() - interval '30 days';
  else
    delete from public.chapter_versions
     where id in (
       select id from public.chapter_versions
        where chapter_id = new.chapter_id and label is null
        order by created_at desc
        offset 10
     );
  end if;
  return null;
end;
$$;

revoke all on function public.prune_chapter_versions() from public, anon, authenticated;
