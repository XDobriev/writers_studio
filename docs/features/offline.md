# Feature: Офлайн-режим написания книг

Реализовано (Этап 1): полноценная работа с текстом открытой книги без подключения к интернету (самолёт, поезд, нестабильная связь) и автоматическая синхронизация при возврате сети.

## Архитектура

### 1. App Shell и ассеты (Service Worker)
- Генератор: [scripts/generate-sw.mjs](../../scripts/generate-sw.mjs), запускается в `npm run build` после `vite build`, `prerender.mjs` и `generate-sitemap.mjs`.
- Генерирует `dist/sw.js` с хэшированным именем кэша `as-shell-<rev>` и списком всех precache-ресурсов (`/`, `manifest.json`, иконки, все JS/CSS/шрифты в `/assets/*` без `.map`).
- Стратегии:
  - `/assets/*` — **CacheFirst** (`as-shell-<rev>`).
  - `/sounds/*` — **CacheFirst** в отдельный кэш `as-media-v1` (кэшируются по требованию при включении звука).
  - Навигационные запросы (`request.mode === 'navigate'`) — **NetworkFirst** с fallback на кэшированный `/` (SPA shell).
  - `/sb/*`, `/api/*`, `/sw.js` и кросс-доменные запросы — обход SW.
- **Безопасное обновление:** SW не вызывает `skipWaiting()` автоматически. Регистрация в [src/lib/swRegister.ts](../../src/lib/swRegister.ts) отслеживает `waiting` worker и показывает ненавязчивую плашку [src/components/SwUpdateBanner.tsx](../../src/components/SwUpdateBanner.tsx) — перезагрузка происходит только по клику «Обновить».
- **Заголовки кэша:** для `/sw.js` задан `Cache-Control: no-cache` в [deploy/nginx.conf](../../deploy/nginx.conf) и [vercel.json](../../vercel.json).

### 2. Офлайн-сессия (защита от истёкшего JWT)
- В [src/lib/auth.tsx](../../src/lib/auth.tsx) `readLocalSession()` различает отсутствие токена и истёкший `access_token` при наличии `user` (`staleSession`).
- Если браузер офлайн (`navigator.onLine === false`) или `getSession()` падает с сетевой ошибкой, выставляется `isOfflineSession = true`: `AuthGuard` пускает к локально сохранённым книгам, а `AuthQuerySync` в [src/App.tsx](../../src/App.tsx) не сбрасывает кэш React Query.
- При возврате сети `AuthProvider` автоматически вызывает `supabase.auth.refreshSession()`. При успехе запускается синхронизация очереди; при явном отказе сервера показывается `SessionExpiredOverlay` без удаления локальных черновиков.
- При явном `signOut()` вызывается `clearOfflineStore()` (защита данных на общем устройстве). При входе другого `userId` `ensureOfflineStoreOwner()` очищает кэш прежнего аккаунта.

### 3. Хранилище `IndexedDB` и предзагрузка книги
- [src/lib/offlineStore.ts](../../src/lib/offlineStore.ts): база `avtorstudio-offline` (v1) с тремя object stores (`chapters`, `outbox`, `meta`) и fallback в память для окружений без IndexedDB.
- [src/lib/offlinePreload.ts](../../src/lib/offlinePreload.ts): хук `useOfflineBookPreload(bookId, chapters)` (подключён в `Editor` и `Dashboard`) в фоне докачивает пачками по 15 глав отсутствующие или обновлённые тексты книги, не перезаписывая главы с несинхронизированными правками в `outbox`.
- `getChapterContentOfflineAware()` в [src/lib/chapters.ts](../../src/lib/chapters.ts) + `networkMode: 'offlineFirst'` в `useChapterContent()` ([src/lib/queries.ts](../../src/lib/queries.ts)): при офлайне или обрыве сети отдаёт главу из `outbox` → `IndexedDB` → `chapterDrafts`.

### 4. Персистентная очередь синхронизации (Outbox) и UX
- [src/lib/useChapterAutosave.ts](../../src/lib/useChapterAutosave.ts):
  - Правки глав (`content`, `title`, `words`, `status`, `synopsis`) и свободных сцен (`draft_scenes`) пишутся в `outbox` с схлопыванием по ключу (`chapter:<id>`, `draft:<id>`) и сохранением исходного `baseUpdatedAt`.
  - При открытии книги очередь гидрируется из `IndexedDB`, восстанавливает несинхронизированные правки в кэш React Query и при наличии сети сразу отправляет их.
  - Конфликты после долгого офлайна разрешаются прежним механизмом оптимистичной блокировки: серверная версия уходит в «Историю версий», локальный текст остаётся в главе.
  - В офлайне `beforeunload` не показывает диалог «Покинуть сайт?» — правки уже на диске.
- UX-индикация:
  - Новый статус `SaveState = 'offline'` отображается спокойно: «Сохранено локально · ЧЧ:ММ» в `StatusBar`, `Focus` и `Split` без красного `UnsavedBanner`.
  - [src/components/OfflineBanner.tsx](../../src/components/OfflineBanner.tsx) показывает статус офлайн-режима, счётчик ожидающих глав и статус синхронизации при возврате сети.
  - Проверка орфографии ([src/extensions/LanguageTool.ts](../../src/extensions/LanguageTool.ts)) ставится на паузу без сетевых ошибок в офлайне.

## Что запланировано на следующие этапы
- **Этап 2:** создание новых глав, свободных сцен и заметок в офлайне (client-side UUID), миграция React Query persister на IndexedDB, явный переключатель «Доступна офлайн» на карточке книги.
- **Этап 3:** офлайн-редактирование персонажей и хронологии, экран обзора конфликтов после долгого офлайна.
