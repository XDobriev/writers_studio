-- L-43: автокопии соавтора не вытесняют копии владельца.
--
-- Было: хранение и отсев повторов не различали авторов копий. Решено:
--   * сохранение соавтора чистит только его собственные автокопии;
--   * сохранение владельца чистит автокопии каждого автора по тем же правилам
--     (платная книга — старше 30 дней, бесплатная — всё, кроме 10 последних у автора);
--   * три последние автокопии владельца не удаляются по сроку;
--   * повтор отсеивается, только если такая же последняя копия — своя или владельца:
--     чужая копия не заменяет собой ни копию владельца, ни другого соавтора.
--
-- Чья копия, решается при создании (колонка from_coauthor), а не по user_id: после удаления
-- аккаунта соавтора его копии переходят владельцу, но своими для счёта не становятся.
--
-- Тариф по-прежнему берётся у владельца книги. Именованные версии не чистятся.
-- Миграция сама ничего не удаляет: чистка идёт при следующей автокопии главы.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/version_prune_authors.sql.
--
-- ROLLBACK: выполнить заново create or replace function public.chapter_versions_dedup() из
-- 20261022000500_chapter_versions_retention.sql и public.prune_chapter_versions() из
-- 20261207210000_version_retention_by_book_owner.sql, затем
-- alter table public.chapter_versions drop column from_coauthor.

alter table public.chapter_versions add column if not exists from_coauthor boolean;

update public.chapter_versions v
   set from_coauthor = v.user_id is distinct from b.user_id
  from public.chapters c
  join public.books b on b.id = c.book_id
 where c.id = v.chapter_id and v.from_coauthor is null;

alter table public.chapter_versions alter column from_coauthor set not null;

-- Главы, уже лежащие в корзине: отметка ставится и в снимке, пока в нём исходный автор.
-- Восстановление переписывает user_id удалённого аккаунта на владельца раньше триггера.
update public.deleted_chapters d
   set snapshot = jsonb_set(d.snapshot, '{versions}', (
         select coalesce(jsonb_agg(
                  x || jsonb_build_object('from_coauthor', (x ->> 'user_id')::uuid is distinct from b.user_id)), '[]'::jsonb)
           from jsonb_array_elements(d.snapshot -> 'versions') x))
  from public.books b
 where b.id = d.book_id and jsonb_typeof(d.snapshot -> 'versions') = 'array';

create or replace function public.chapter_versions_dedup()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_last record;
begin
  -- Клиент эту колонку задать не может (вставка разрешена только по колонкам); восстановление
  -- из корзины приносит её из снимка, а в старых снимках её нет. Функция без security definer:
  -- участник видит владельца через RLS, а посторонний не видит ни книги, ни копий и по ответу
  -- вставки не узнаёт, что в главе.
  if current_user = 'authenticated' or new.from_coauthor is null then
    new.from_coauthor := new.user_id is distinct from (
      select b.user_id
        from public.chapters c
        join public.books b on b.id = c.book_id
       where c.id = new.chapter_id);
  end if;

  new.content_hash := md5(new.content);
  if new.label is not null then
    return new;
  end if;

  select v.content_hash, v.user_id, v.from_coauthor into v_last
    from public.chapter_versions v
   where v.chapter_id = new.chapter_id
   order by v.created_at desc
   limit 1;
  if v_last.content_hash is distinct from new.content_hash then
    return new;
  end if;

  if not v_last.from_coauthor or (new.from_coauthor and v_last.user_id = new.user_id) then
    return null;
  end if;
  return new;
end;
$$;

create or replace function public.prune_chapter_versions()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_owner uuid;
  v_paid boolean;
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
  v_paid := public.is_paid(v_owner);

  delete from public.chapter_versions
   where id in (
     select v.id
       from (
         select id, user_id, from_coauthor, created_at,
                row_number() over (partition by user_id, from_coauthor order by created_at desc) as n
           from public.chapter_versions
          where chapter_id = new.chapter_id and label is null
       ) v
      where (not new.from_coauthor or (v.from_coauthor and v.user_id = new.user_id))
        and case
              when v_paid then v.created_at < now() - interval '30 days'
                               and not (not v.from_coauthor and v.n <= 3)
              else v.n > 10
            end
   );
  return null;
end;
$$;

revoke all on function public.chapter_versions_dedup() from public, anon, authenticated;
revoke all on function public.prune_chapter_versions() from public, anon, authenticated;
