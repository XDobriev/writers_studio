# Авторизация

Email/пароль, Telegram Login Widget и VK ID используют Supabase Auth. После входа
`usePostAuthRedirect` восстанавливает переход к книгам или ожидающую оплату.

## Закрытие регистрации

`feature_flags.registration_open` управляет созданием новых аккаунтов. Значение
`false` закрывает регистрацию, а `true` и отсутствие строки разрешают её.
Форма читает публичный флаг и до входа. Supabase Auth независимо проверяет флаг через
Postgres-хук `public.guard_email_registration(jsonb)` и при закрытой регистрации
возвращает HTTP 403 с сообщением «Регистрация временно закрыта».

`telegram-auth` и `vk-auth` проверяют флаг перед `admin.createUser`. Хук
пропускает служебный аккаунт, если его адрес соответствует ID в доверенном
`app_metadata`. Данные из `user_metadata` на решение не влияют. Вход
существующих пользователей и восстановление пароля проходят без этого хука.

После применения миграции `20261204123751_guard_email_registration.sql` в
Supabase Dashboard → Authentication → Hooks включите **Before User Created**,
выберите тип **Postgres**, схему `public` и функцию `guard_email_registration`.
Для отката поведения отключите этот хук в Dashboard.

В изолированном окружении проверьте `supabase/tests/guard_email_registration.sql`,
регистрацию при обоих значениях флага и вход существующего пользователя.
После повторного открытия регистрации проверьте создание аккаунтов через
Telegram и VK. [Документация Supabase по Before User Created](https://supabase.com/docs/guides/auth/auth-hooks/before-user-created-hook)

## Согласие на обработку данных

Новый аккаунт через Telegram или VK создаётся только с галочкой на вкладке «Регистрация».
Галочка хранится в `sessionStorage` (`src/lib/pdConsent.ts`), переживает возврат из Telegram и
расходуется одним вызовом. `src/lib/socialAuth.ts` передаёт её параметрами `?pd_consent=1&pd_consent_revision=2026-12-31`;
без отметки функции отвечают `403 consent_required`. Вход существующих пользователей не меняется.
На вкладке «Войти» под этим отказом показывается кнопка «Перейти к регистрации».
Тело запроса не расширено: новая редакция передаётся параметром URL. При выкладке новой
редакции сначала обновляется БД, затем Edge Functions, затем фронт.

Дата и редакция согласия сохраняются в `profiles.pd_consent_at` и `pd_consent_revision`
(миграция `20261205233428_pd_consent_record.sql`, проверка `supabase/tests/pd_consent_record.sql`).
Редакция передаётся в `user_metadata` при создании аккаунта, дату ставит триггер; пользователь изменить
эти колонки не может. Редакция — константа `PD_CONSENT_REVISION` в `supabase/functions/_shared/pdConsent.ts`:
меняя текст `/consent`, меняйте и её (фронт и функции выкатываются оба). Сервер принимает только
редакции из списка в `handle_new_user_profile`, поэтому новую сначала добавляют миграцией и применяют
в проде, затем выкатывают обе функции (Telegram/VK), затем фронт; прежние редакции из списка не убирают.
Старый запрос без параметра редакции соответствует прежней редакции 2026-12-08, а не новой.
Аккаунты, созданные
раньше, остаются без отметки.

## Источник регистрации

При регистрации сохраняется, откуда пришёл человек: [lead-tracking.md](lead-tracking.md).

## Служебные адреса Telegram и VK

`telegram-auth` и `vk-auth` создают пользователя через `admin.createUser`.
Supabase Auth добавляет ID провайдера в `app_metadata` после вставки
`auth.users` в той же транзакции. Поэтому служебный адрес `*.local` проверяется
по итоговой записи перед коммитом. Адрес должен совпасть с ID из
`app_metadata`. При смене email проверка выполняется до обновления.

Проверка Postgres — `supabase/tests/social_signup_reserved_email.sql`.

## Telegram и CSP

Официальный iframe-виджет `https://telegram.org/js/telegram-widget.js?22` использует
`data-auth-url`, а не `data-onauth`: обработчик `data-onauth` компилируется через
`eval` и несовместим с production CSP. `unsafe-eval` запрещён и в
`deploy/nginx.conf`, и в `vercel.json`; разрешений `script-src https://telegram.org`
и `frame-src https://oauth.telegram.org` достаточно для redirect-варианта.

1. `useTelegramAuth` создаёт случайный одноразовый `tg_state` в `sessionStorage`
   текущей вкладки и передаёт same-origin `/login?tg_state=…` в `data-auth-url`.
   Параметры `tab` и `plan` сохраняются; ожидающая оплата и согласие на рекуррент
   остаются в прежнем `sessionStorage`. Возврат выполняется в той же вкладке.
   Адрес, с которого `AuthGuard` отправил на вход (например `/invite/<токен>`), живёт
   в `location.state` и переход на telegram.org не переживает: он ждёт рядом со state
   (`telegram_return_to`) и читается после входа. В `data-auth-url` его не кладём —
   токен приглашения увидела бы Метрика.
   Пока официальный JS создаёт iframe, URL временно содержит тот же state:
   скрипт копирует его в мобильный `return_to`. После загрузки URL восстанавливается.
   `analytics.pageUrl` удаляет `tg_state` из просмотров и referer, в том числе
   при срабатывании SPA-счётчика до загрузки скрипта; Sentry удаляет query целиком.
2. Telegram добавляет `id`, `first_name`, необязательные `last_name`, `username`,
   `photo_url`, `auth_date`, `hash` в query. В `main.tsx`, до мониторинга и Метрики,
   `captureTelegramCallback` удаляет эти поля и state из URL через `replaceState`.
   Callback с отсутствующим/чужим/повторным state, дубликатами или неверными типами
   отклоняется. При недоступном хранилище вход отклоняется; доступен email.
   Мобильный `#tgAuthResult` декодируется и проверяется здесь же, только вместе
   с исходным query-state из `return_to`. Без этого официальный JS мог бы
   автоматически превратить чужой fragment в callback с новым локальным state.
3. Только поля Telegram передаются в `telegram-auth`. Значения query декодируются
   `URLSearchParams` один раз и сохраняются строками, включая пустые строки:
   числовая нормализация, повторное декодирование и включение `plan`/`tg_state`
   в подписываемый payload нарушили бы HMAC.
4. Edge Function проверяет структуру, HMAC-SHA256 с ключом SHA256(bot token) через
   Web Crypto `verify`, возраст `auth_date` ≤15 минут и будущее ≤60 секунд.
   Защита служебного email и совпадение `app_metadata.telegram_id`, а также флаг
   регистрации остаются обязательными. Клиентские поля не подтверждают личность.
5. Edge Function возвращает прежний одноразовый `token_hash`; браузер вызывает
   `supabase.auth.verifyOtp({ token_hash, type: 'magiclink' })`. Переход после входа
   ждёт завершения callback, в том числе при восстановленной старой сессии.

Существующая Edge Function принимает строковые `id`/`auth_date` redirect-flow:
формат подписи тот же, миграции БД/новые секреты не нужны. В репозитории общая
валидация вынесена в `_shared/telegramAuth.ts` и строже проверяет форму payload.
Для новых окружений домен сайта должен быть привязан к боту через BotFather.

**Вся кнопка нажимается (B-64).** Видимая кнопка нарисована нами, а касание принимает лежащий
поверх прозрачный iframe Telegram. Его ширину (около 220 px) задаёт сам виджет и наш `width: 100%`
сбрасывает, поэтому `fitToSlot` в `useTelegramAuth` растягивает iframe через `transform: scale`.
Без этого правая часть кнопки на телефоне молчала, и вход «иногда не работал».

Проверено 03.11.2026: [официальная документация виджета](https://core.telegram.org/widgets/login-legacy),
[исходный скрипт](https://telegram.org/js/telegram-widget.js?22),
[Supabase verifyOtp](https://supabase.com/docs/reference/javascript/auth-verifyotp).
Новая [Telegram Login / OIDC](https://core.telegram.org/bots/telegram-login)
использует другой протокол и здесь не внедряется.

Проверки: `npm run test` (callback, StrictMode, HMAC, auth_date, типы),
`npx playwright test e2e/telegram-auth.spec.ts` (реальный официальный JS под обоими
CSP; нужен доступ к telegram.org и настроенный `VITE_TELEGRAM_BOT_USERNAME`).
Тест iframe не выполняет вход в личный Telegram-аккаунт. На целевом production-домене
после отдельного разрешённого релиза нужен ручной smoke с настоящим аккаунтом.
