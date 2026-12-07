# Feature: Соавторы книги (F-1)

**Маршрут принятия:** `/invite/:token`. Владелец управляет соавторами в окне «Соавторы» на дашборде книги.

## Роли

`owner | editor | viewer`. Определяет `private.book_role(book_id)`; проверки — `can_view_book`, `can_edit_book`, `can_view_chapter`, `can_edit_chapter` (схема `private`, `SECURITY DEFINER`, `search_path = ''`).

| Роль | Может |
|---|---|
| `owner` | всё: паспорт и обложка книги, фон и стиль карты, публичная ссылка, соавторы, удаление книги, цель дня |
| `editor` | писать и править главы, героев, связи, хронологию, карту, заметки, свободные сцены; экспорт |
| `viewer` | читать. В RPC есть, в UI не предлагается: режима только чтения в редакторе нет |

Сколько хранить автокопии глав, тоже решает тариф владельца (`prune_chapter_versions`), кто бы ни сохранял снимок.

Интерфейс внутри чужой книги следует тому же тарифу (`useBookEntitlements`): лимиты персонажей и событий, частота автоснимков, создание именованных версий, подписи в «Версиях». Узнаёт его соавтор через RPC `book_owner_is_paid` (только «платный или нет»; профиль владельца не виден). При упоре в лимит Pro ему не предлагается: снять лимит может только владелец. Исключения: уже созданные именованные версии видит и тот, у кого платный свой тариф (среди них аварийные копии); форматы экспорта зависят от своего тарифа.

`user_id` в дочерних таблицах означает «кто создал», а не ключ доступа. Автора строки подменить нельзя: триггер `keep_user_id` (при UPDATE) и `set_user_id` (при INSERT). Статистика письма (`writing_daily_progress`, `writing_snapshots`) принадлежит владельцу книги. Лимиты Free считаются по владельцу (`enforce_free_plan_limits`), Pro-доступ соавтору не даётся.

## Данные

- `book_collaborators (book_id, user_id, role, invited_by, created_at)` — клиент только читает (политика `collaborators select`: свои строки и строки своих книг). Запись только через RPC.
- `book_invitations` — прямого доступа нет. Токен ≥ 128 бит, в БД только `sha256`, срок 7 дней.
- RPC: `create_book_invitation`, `accept_book_invitation`, `list_book_collaborators`, `remove_book_collaborator`, `revoke_book_invitation`. Закрыты для `anon`.
- Связи глав и персонажей (POV, ручная связь, автоопределение упоминаний): `change_chapter_character_links` и `sync_character_chapters` проверяют роль в книге (`can_edit_book`), а не автора строки; новая строка получает `user_id` вызывающего, как требует политика insert.
- Миграции: `20261206190000_book_collaborators.sql`, `20261206200000_collaborators_rpc.sql`, `20261207150000_collaborators_character_links.sql`. SQL-тесты: `supabase/tests/book_collaborators.sql`, `book_collaborators_rpc.sql`, `book_collaborators_links.sql`.

## Приглашение

1. Владелец вводит почту (или берёт «ссылку без письма») в `CollaboratorsModal`.
2. Edge Function `invite-collaborator` проверяет JWT, вызывает RPC от имени пользователя и отправляет письмо (`_shared/collaboratorInvite.ts`, транзакционное, без согласия на рассылку). Ответ `{ link, emailed }`.
3. Получатель открывает `/invite/<токен>` и принимает **только кнопкой**: почтовые сканеры открывают ссылки сами.
4. Лимиты: 3 соавтора вместе с ожидающими приглашениями на книгу, 20 приглашений в сутки. Ответ на неверный, просроченный и принятый токен одинаковый.

Токен маскируется в Метрике (`analytics.ts`) и Sentry (`sentryScrub.ts`); `/invite` закрыт от индексации (`public/robots.txt`, `deploy/nginx.conf`).

## Клиент

- `src/lib/collaborators.ts`, ключи `myCollaborations` и `bookCollaborators` в `queries.ts`. `book-collaborators` не сохраняется в персистер кэша.
- `Home.tsx`: раздел «Книги, где вы соавтор». `BookCard` с `sharedRole` без меню.
- `Dashboard`, `Sidebar` («Поделиться»), `Map` («Фон», стиль карты), `Editor` (цель дня): элементы владельца скрыты для редактора.

## Не сделано

Конфликты и офлайн при двух писателях; чистка файлов редакторов в Storage при удалении книги; роль `viewer` в UI; цель «приглашение соавтора» в Политике конфиденциальности.
