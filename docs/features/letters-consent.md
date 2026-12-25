# Письма о книге: вопрос и почта

Автор соглашается на письма (итог недели, напоминание, предложения по тарифам) в карточке на полке и в обзоре
книги или в настройках. Сами письма и их выборки — [email-map.md](../email-map.md).

## Вопрос

- Появляется, когда в своей книге 500 слов или импортирована рукопись: правило общее с пробой Pro
  (`startsAutoTrial`), решает `shouldAskLetters` в `src/lib/marketingConsent.ts`.
- Стоит внутри карточки о пробе (`src/components/TrialNotice.tsx`). О пробе сказать нечего — вопрос идёт отдельной
  карточкой. Пока проба вот-вот включится сама, вопроса нет, иначе карточка сменилась бы на глазах.
- Задаётся один раз. «Не нужно» и крестик — отказ: `profiles.letters_answered_at` и отметка в `localStorage`. Согласие ставит ту же отметку: сразу после ответа страница может открыться со старым профилем из кэша.
  Не спрашиваем и тех, кто уже решал о письмах раньше (`marketing_consent_at`).
- Галочка пустая. Проба Pro от ответа не зависит.

## Согласие

- `answer_letters(boolean)` пишет `marketing_consent` и `offers_consent`.
- `offers_consent` — согласие с текстом, где названы предложения по тарифам. Галочка в форме регистрации его **не** даёт:
  там о предложениях не сказано. Письма с предложениями слать только при `offers_consent`.
- Отзыв любым путём (настройки, `/unsubscribe`, кнопка почтового клиента) триггер `letters_withdrawn` дополняет:
  снимает `offers_consent` и стирает почту в профиле. Запросы в `private.contact_email_requests` живут до 8 дней:
  по ним считается лимит писем на ящик. Так и сказано в политике.

## Почта для Telegram и VK

Адрес аккаунта у них служебный (`*.local`), вход он и определяет, поэтому почта для писем хранится отдельно.

1. `confirm-contact-email` (Edge Function, `verify_jwt: true`) получает токен от `request_contact_email`, отправляет
   письмо и записывает согласие. Адрес пока в `contact_email_pending`. Письмо не ушло — возвращает прежнее значение;
   попытка в лимите остаётся.
2. Кнопка в письме ведёт на `/confirm-email?token=…`, там ещё одна кнопка: сканеры почты открывают ссылки сами.
3. `confirm_contact_email` переносит адрес в `contact_email`. Действует только последняя ссылка, 7 дней.

- `request_contact_email` доступна только `service_role`: получив токен сам, автор подтвердил бы чужой адрес.
- Лимиты: 5 писем в сутки с аккаунта и 2 на один ящик со всех аккаунтов. Адреса не из ASCII отклоняются: почта сводит
  `ｇmail.com` к `gmail.com`, и лимит на ящик обходился бы.
- Неподтверждённый адрес стирается через 7 дней (`contact-email-cleanup`, ежедневно 03:40 UTC).
- Куда писать, решает `letters_address`: почта входа, а для `*.local` — `contact_email`.
- Как обращаться, решает `letters_name`: имя из профиля, затем из аккаунта (у Telegram и VK это `first_name`), затем начало адреса.
- Письма об оплате сюда не ходят: у них `billing_email`.

## Выкладка

Миграция `20261225120000_letters_consent.sql` → `confirm-contact-email` и три рассылки (`retention-email`, `weekly-report`,
`founder-letter`: общий `testSend.ts`) → клиент. Клиент читает новые колонки профиля: без миграции профиль не загрузится.
`20261225160000_letters_name_ascii_addresses.sql` (обращение по имени, адреса только ASCII) → три рассылки, `confirm-contact-email`
и `invite-collaborator`. Клиент от неё не зависит.

Проверки: `supabase/tests/letters_consent.sql`, `src/components/TrialNotice.test.tsx`,
`src/components/SettingsLetters.test.tsx`, `src/lib/marketingConsent.test.ts`, `src/pages/ConfirmEmail.test.tsx`,
`supabase/functions/_shared/contactEmail.test.ts`.
