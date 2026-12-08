# Feature: Офлайн-режим написания книг

Реализованы **Этап 1**, **Этап 2** и **Этап 3**: полноценное чтение, редактирование и создание глав, свободных сцен, заметок, персонажей и событий хронологии без подключения к интернету (самолёт, поезд, нестабильная связь), хранение кэша React Query в IndexedDB, обзор конфликтов после долгого офлайна, локальный экстренный бэкап очереди в JSON и автоматическая синхронизация при возврате сети.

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
- [src/lib/useChapterAutosave.ts](../../src/lib/useChapterAutosave.ts) (очередь — [saveQueue.ts](../../src/lib/saveQueue.ts)):
  - Правки глав (`content`, `title`, `words`, `status`, `synopsis`) и свободных сцен (`draft_scenes`) пишутся в `outbox` с схлопыванием по ключу (`chapter:<id>`, `draft:<id>`) и сохранением исходного `baseUpdatedAt`.
  - При открытии книги очередь гидрируется из `IndexedDB`, восстанавливает несинхронизированные правки в кэш React Query и при наличии сети сразу отправляет их.
  - Расхождение с сервером (долгий офлайн, устаревшая вкладка, второе устройство, соавтор) разрешается [без потери чужого текста](#stale-text).
  - В офлайне `beforeunload` не показывает диалог «Покинуть сайт?» — правки уже на диске.
- UX-индикация:
  - Новый статус `SaveState = 'offline'` отображается спокойно: «Сохранено локально · ЧЧ:ММ» в `StatusBar`, `Focus` и `Split` без красного `UnsavedBanner`.
  - [src/components/OfflineBanner.tsx](../../src/components/OfflineBanner.tsx) показывает статус офлайн-режима, счётчик ожидающих глав и статус синхронизации при возврате сети.
  - Проверка орфографии ([src/extensions/LanguageTool.ts](../../src/extensions/LanguageTool.ts)) ставится на паузу без сетевых ошибок в офлайне.

### 5. Офлайн-создание сущностей, перенос кэша React Query и дашборд (Этап 2)
- **Client-side UUID и идемпотентность:** [useOutlineMutations.ts](../../src/lib/useOutlineMutations.ts) и [useNoteMutations.ts](../../src/lib/useNoteMutations.ts) в офлайне генерируют UUID на клиенте (`newClientUuid()`), мгновенно добавляют главы, свободные сцены (`draft_scenes`) и заметки (`notes`) в кэш и ставят операции `*_create` / `*_update` / `*_delete` в `outbox`.
- **Умное схлопывание:** `*_create` + `*_update` объединяются в один `*_create` (на сервер уходит один `INSERT` уже с финальным текстом), а `*_create` + `*_delete` взаимно аннулируются без сетевых запросов. При повторной отправке после обрыва сети `createChapter`, `createDraftScene` и `createNote` идемпотентно обрабатывают код `23505`.
- **Порядок синхронизации с учётом FK:** [offlineSync.ts](../../src/lib/offlineSync.ts) синхронизирует `outbox` в порядке `chapter_create → draft_create → note_create → *_update → *_delete`; привязанная к новой главе заметка ждёт завершения `chapter_create`.
- **React Query Persister в IndexedDB:** [queryPersister.ts](../../src/lib/queryPersister.ts) хранит дегидрированный кэш React Query в `avtorstudio-offline` (`meta['react-query-cache']`) с разовой миграцией из `localStorage` и fallback для окружений без IndexedDB.
- **Индикатор на дашборде:** [OfflineBookCard.tsx](../../src/components/OfflineBookCard.tsx) на `Dashboard` показывает количество кэшированных глав, размер локальной копии, число ожидающих правок и кнопку обновления офлайн-копии.

### 6. Персонажи, хронология, обзор конфликтов и экстренный бэкап (Этап 3)
- **Офлайн-персонажи:** [useCharacterMutations.ts](../../src/lib/useCharacterMutations.ts) и [Characters.tsx](../../src/pages/Characters.tsx) поддерживают создание (с client-side UUID), редактирование карточки (статус `Сохранено локально`, клиентский поиск в офлайне) и удаление (включая автоудаление пустой карточки через `useDiscardEmptyDraft` с аннулированием `character_create`). В [queries.ts](../../src/lib/queries.ts) реактивный оверлей `applyCharactersOfflineOverlay` (через `useOutboxBookItems`) накладывает `outbox` поверх страниц `useInfiniteQuery`, не нарушая пагинацию. Загрузка портрета ([CharacterHeroBlock.tsx](../../src/components/CharacterHeroBlock.tsx)) и изменение связей ([useCharacterRelationships.ts](../../src/lib/useCharacterRelationships.ts)) в офлайне мягко сообщают о необходимости сети.
- **Офлайн-хронология:** [Timeline.tsx](../../src/pages/Timeline.tsx) поддерживает создание, редактирование, переупорядочивание (drag-and-drop) и удаление событий хронологии в офлайне с идемпотентностью `23505`, оверлеем `fetchTimelineEventsWithOfflineOverlay` в [queries.ts](../../src/lib/queries.ts) и защитой от FK `23503` (при удалении главы в офлайне [useOutlineMutations.ts](../../src/lib/useOutlineMutations.ts) обнуляет `chapter_id` в кэше и `outbox`, а [offlineSync.ts](../../src/lib/offlineSync.ts) повторяет запись с `chapter_id: null`).
- **Журнал и обзор конфликтов:** при разрешении конфликта главы или свободной сцены (в [useChapterAutosave.ts](../../src/lib/useChapterAutosave.ts) и [offlineSync.ts](../../src/lib/offlineSync.ts)) запись фиксируется в `meta['offline-conflicts']` (`recordOfflineConflict`; у сцены `kind: 'draft'`, а в `chapterId` / `chapterTitle` лежит сцена). В [OfflineBookCard.tsx](../../src/components/OfflineBookCard.tsx) на дашборде отображается список затронутых глав и сцен со ссылкой прямо в редактор и кнопками «Понятно» / «Отметить все решёнными».
- **Локальный экстренный бэкап:** при наличии несинхронизированных правок (`pendingCount > 0`) в [OfflineBookCard.tsx](../../src/components/OfflineBookCard.tsx) доступна кнопка «Скачать бэкап», сохраняющая текущую очередь `outbox` книги в `.json`-файл (`buildOfflineBackupSnapshot`).

<a id="stale-text"></a>

## Защита текста от устаревшей вкладки и второго устройства

Действует для глав и свободных сцен во всех путях записи: автосохранение, фоновая отправка очереди, keepalive при закрытии вкладки. Отправка — в [chapterSync.ts](../../src/lib/chapterSync.ts).

- **Запись текста условна:** она проходит, только если `updated_at` на сервере тот же, от которого печатали. Правка одних метаданных (название, статус, синопсис) условия не ставит и версию текста не сдвигает.
- **Версия берётся от показанного текста, а не из кэша.** React Query обновляет кэш при возврате на вкладку, а редактор остаётся со старым текстом. `RichEditor` сообщает о посеве (`onSeed`), `trackShownChapter` / `trackShownDraft` запоминают версию и текст. В очереди это `baseUpdatedAt` и `baseContent` (от первой правки пачки) и `sentContent` — последний отправленный нами текст, чтобы потерянный ответ сервера не выглядел чужой правкой.
- **Расхождение:** сначала сохраняется чужой текст, потом пишется свой. Глава — в «Версии». Сцена — отдельной сценой «<название> (копия из другого окна, ЧЧ:ММ)»: таблицы версий у сцен нет, а черновики видны на всех тарифах. Id копии выводится из `id` и `updated_at` оригинала, поэтому повтор после обрыва не плодит копии. Если копию сохранить не удалось, свой текст не пишется и остаётся в очереди.
- **Keepalive** прочитать сервер не может: условный запрос просто не применяется, правка остаётся в очереди и разбирается при следующем открытии.
- **Уход со страницы со сценой:** IndexedDB отстаёт от быстрого ввода, поэтому неотправленная сцена пишется ещё и синхронно в `localStorage` (`keepSceneForNextLaunch`), а при следующем запуске переезжает в очередь. У глав эту роль играет `chapterDrafts`.
- **Открытие сцены:** редактор засеивается только после того, как очередь с устройства наложена на кэш (`outboxRestored`); список сцен с сервера тоже накладывает неотправленные правки.
- **Одна глава отправляется по очереди:** фоновый синк и редактор не сохраняют одну и ту же чужую версию дважды.
- **Повторное создание сцены (`23505`):** если её на сервере уже меняли и текст другой, он уходит в копию.
- **Копии не накапливаются**, пока двое пишут по очереди: прежняя копия дополняется, если новый чужой текст содержит её целиком ([textContainment.ts](../../src/lib/textContainment.ts): одна вставка в одном месте). Правка или удаление в чужом тексте дают новую копию. То же правило не даёт лишней копии записям очереди без точки отсчёта (старая версия приложения).
- **Удаление сцены** сверяется с тем, что удаляющий видел (`DeleteGuard`, в очереди — `seen`). Если на сервере есть невиденный текст, он сначала уходит в копию. Удаляется только проверенная версия (`updated_at`).
- **Набранное в удалённой или перенесённой сцене** сохраняется новой сценой «<название> (спасённый текст)» (`rescueDeletedScene`); следующие правки из того же редактора идут в неё. Если нового текста не было, удалённое не возвращается.
- **Перенос сцены в рукопись** берёт свежий текст с сервера (`readSceneForMove`), потому что после переноса сцена удаляется. Соавтор может переносить сцену владельца: `user_id` новой главы ставит триггер `private.set_user_id`. Пока перенос идёт, сцену могут дописать (здесь или на другом устройстве): удаление сверяет её с перенесённым текстом и невошедшее оставляет копией, а набранное, но ещё не отправленное, не отменяется и после удаления спасается как набор в удалённой сцене.
- **Уведомление:** сразу в редакторе и в карточке конфликтов на дашборде.
- **Не покрыто:** набранное в главе, удалённой в другом месте, не восстанавливается; удаление главы из устаревшей вкладки не сверяется с чужим текстом.

## Единое правило записи сущностей (`offlineMutations`)

Правило «записать в сеть сейчас или поставить в outbox» живёт в одном месте — [offlineMutations.ts](../../src/lib/offlineMutations.ts); отличия сущностей (форма кэша, ключи, очередь, репозиторий) — конфигурация в [offlineAdapters.ts](../../src/lib/offlineAdapters.ts). Хуки (`useTimelineMutations`, `useNoteMutations`, `useCharacterMutations`, `useOutlineMutations`, `useMapMutations`) только выражают намерение: `create / update / remove / reorder / batch`.

- **Офлайн-решение:** `navigator` офлайн ИЛИ офлайн-сессия (`useIsOfflineSession`) ИЛИ сущность ещё лежит в outbox (create на сервер не ушёл).
- **Сбой сети:** если запрос не дошёл до сервера, правка уходит в очередь без ошибки. Сбоем сети считается и браузер без сети, и оборванный fetch при `navigator.onLine === true` (капризный Wi-Fi, мобильная сеть): единое определение — `isNetworkFailure` в `useOnlineStatus.ts`; ответ сервера с кодом сбоем сети не считается. Раз события `online` в таком случае не будет, `useGlobalOfflineSync` после сетевой неудачи повторяет отправку очереди по таймеру (5 с, удваивая паузу до 60 с); настоящие ошибки сервера по таймеру не повторяются. Настоящая ошибка (RLS, валидация, `DbError`) при живой сети пробрасывается; очередь её не прячет. Для этого create всегда отправляется с клиентским `id` (повтор идемпотентен по `23505`).
- **Откат:** `onError: 'keep'` (набранное остаётся, повторит debounce) или `'invalidate'` (перечитать список); удаление при ошибке возвращает строку в кэш.
- **Ответ сервера** вливается через `mergeConfirmed` без «эха»; кэш списка глав ответ не принимает (`updated_at` главы принадлежит автосохранению).
- **Порядок:** `reorder` ставит в очередь позиционные правки только изменившихся строк (`*_update` с `position`; заметки — `note_update { position }`, воспроизводится через `reorderNotes`). Старые записи outbox совместимы.
- **Карта** (локации, связи, штампы) в outbox не поддерживается: адаптеры без очереди, сбой сети остаётся ошибкой, общие только оптимистичный кэш и merge.
- Контрактные тесты: `offlineMutations.contract.test.ts` гоняет одни и те же случаи по всем адаптерам. Решение: [ADR-0002](../adr/0002-offline-entity-mutations.md).
