# Настройка Resend + Supabase SMTP

Состояние на 25.10.2026: домен `avtorstudio.com` подтверждён в Resend (регион Ireland, eu-west-1), письма из Edge Functions и auth-письма Supabase идут через Resend.

## Что где настроено

| Что | Где | Значение |
|---|---|---|
| Домен | Resend → Domains | `avtorstudio.com`, Verified |
| DNS (Timeweb Cloud → Домены → DNS) | три записи Resend | TXT `resend._domainkey`, CNAME `send` → `send.forge.rmta.net`, CNAME `rsend` → `rsend-euw1.forge.rmta.net` |
| Ключ для Edge Functions | Resend → API keys, `avtorstudio-edge-functions` (Sending access) | Edge Secrets: `RESEND_API_KEY` |
| Ключ для auth-SMTP | Resend → API keys, `supabase-auth-smtp` (Sending access) | Supabase Auth SMTP, поле Password |
| Отправитель Edge Functions | Edge Secrets `EMAIL_FROM` (необязателен) | по умолчанию `Авторская студия <studio@avtorstudio.com>` |

## Supabase SMTP (auth-письма)

Задаётся в Dashboard → Authentication → Emails → SMTP Settings или Management API (`PATCH /v1/projects/<ref>/config/auth`).

| Поле | Значение |
|---|---|
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | API-ключ Resend (`supabase-auth-smtp`) |
| Sender Name | `Авторская студия` |
| Sender Email | `studio@avtorstudio.com` (до 2026-12-06 был `noreply@`, ящика под которым нет; заменён через Management API) |

## Шаблоны auth-писем и Темы (Subject)

В Dashboard → Authentication → Emails → Templates для каждого типа необходимо задать русскую тему (Subject) и вставить HTML из соответствующего файла этой папки.

> ⚠️ **Важно для антиспама Gmail:** Если тема письма на английском («Reset Your Password»), а тело на русском — Gmail присваивает высокий спам-рейтинг и отправляет письмо в Спам!

| Тип в Supabase | Тема письма (Subject) | Файл шаблона |
|---|---|---|
| Confirm signup | `Подтверждение почты в Авторской студии` | `confirm-signup.html` |
| Reset password | `Сброс пароля в Авторской студии` | `reset-password.html` |
| Magic Link | `Вход в Авторскую студию` | `magic-link.html` |
| Email change | `Подтверждение смены email в Авторской студии` | `email-change.html` |
| Invite user | `Приглашение в Авторскую студию` | `invite.html` |
| Reauthentication | `Код подтверждения в Авторской студии` | `reauthentication.html` |

Приложение пока не отправляет приглашения и не запрашивает повторную аутентификацию; шаблоны нужны на случай отправки из Dashboard.

### Ссылка на сброс пароля (TokenHash vs ConfirmationURL)

- **Рекомендуемый вариант (прямой домен):** `{{ .SiteURL }}/reset-password?token_hash={{ .TokenHash }}`
  - Генерирует: `https://avtorstudio.com/reset-password?token_hash=...`
  - Домен письма (`avtorstudio.com`) совпадает с доменом ссылки — улучшает спам-рейтинг, нет чужого домена `supabase.co`.
  - Приложение на `/reset-password` автоматически валидирует `token_hash` через `supabase.auth.verifyOtp`.
- **Дефолтный вариант Supabase:** `{{ .ConfirmationURL }}`
  - Генерирует длинную техническую ссылку: `https://<ref>.supabase.co/auth/v1/verify?token=...&type=recovery&redirect_to=https://avtorstudio.com/reset-password`

## Логотип в письме (PNG)

Gmail, Outlook и другие почтовики **не поддерживают SVG** в письмах (блокируют из соображений безопасности).
Для писем используется `https://avtorstudio.com/logo-email.png` (96×96 retina PNG, прозрачный фон).

## Аватарка отправителя в Gmail

В Gmail круглая иконка профиля отправителя не берётся из favicon сайта. Чтобы она появилась:
Все письма (auth через SMTP и Edge Functions) уходят с `studio@avtorstudio.com`: это алиас ящика `hello@` в Timeweb, отдельный адрес заводить не нужно.

1. Зарегистрировать бесплатный Google-аккаунт на адрес `studio@avtorstudio.com` (выбрать «Использовать текущий адрес эл. почты»); код подтверждения придёт в ящик `hello@` в Timeweb.
2. В профиле аккаунта указать имя «Авторская студия» и загрузить аватар `marketing/brand/avatar-dark.png` (закрытая папка, только локально).
3. Пользователи Gmail увидят логотип рядом с письмами от `studio@avtorstudio.com`. Gmail подхватывает аватар не сразу, иногда через несколько дней.

Проверено 2026-12-06: письмо сброса пароля от `studio@` пришло в Gmail во «Входящие», SPF, DKIM (`avtorstudio.com`) и DMARC — PASS.

## Ротация ключа

1. Resend → API keys → создать новый ключ (Sending access), старый удалить после замены.
2. Edge Functions: `npx supabase secrets set RESEND_API_KEY=<ключ> --project-ref joaxeoavjvlqmtlepkrr`.
3. Auth-SMTP: обновить Password в SMTP Settings.
