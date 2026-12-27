# Feature: Хронология

**Маршрут:** `/books/:id/timeline`

## Компоненты

- `src/pages/Timeline.tsx` — UI: тулбар, список/лента, мобильный sidebar drawer.
- `src/lib/timeline.ts` — CRUD событий через `createRepository`.
- `src/components/TimelineEventCard.tsx` — карточка события: редактирование типа, названия, описания, эпохи, главы. Удаление — корзина в углу карточки: крестик рядом с крестиком панели читался как «закрыть».
- `src/components/TimelineEventSummary.tsx` — компактная карточка для списка на телефоне (только чтение).
- `src/components/TimelineFilters.tsx` — фильтры по слоям; `variant="sidebar"|"mobile"`.
- `src/components/TimelineLane.tsx` — горизонтальная лента: LANE_* константы, SortableNode, DragCard, DnD-контекст.
- `src/components/EventDetailPanel.tsx` — боковая панель деталей события: полный a11y (role/aria-modal/focus/Escape/Tab-trap).
- `src/lib/useCreateOnMount.ts` — хук «создать сразу при переходе» (`?create=true` в URL).

## БД

- Таблица `timeline_events`: поля `era`, `title`, `description`, `type` (plot/character/world/other), `chapter_id` (nullable, on delete set null), `pos`.
- Миграция: `0006_timeline.sql`.

## Функции

- Создание/удаление событий. Фокус сразу в пустом поле названия с подсказкой «Событие». В ленте, на телефоне и при фильтре, скрывающем новое событие, это поле открывается в боковой панели.
- Inline-edit: эра, заголовок, описание, тип, привязка к главе.
- Фильтр по типу в sidebar.
- Вертикальная timeline-лента с цветной шкалой по типу.

## Режимы отображения

Переключатель **Список / Лента** в тулбаре (сохраняется в `localStorage` ключ `timeline-view`).

### Лента (горизонтальная визуализация)

- `TimelineLane` — горизонтальная ось с узлами по `position`.
- `SortableNode` — узел: карточки чередуются выше/ниже оси (`index % 2`), цветной кружок на оси = тип события.
- Drag-and-drop через `@dnd-kit/sortable` (`horizontalListSortingStrategy`). Drag отключён при активном фильтре — в этом случае `useSortable({ disabled: true })`.
- При клике на узел — боковая панель `EventDetailPanel` с полным inline-редактированием (`EventCard`).
- `reorderTimelineEvents` в `timeline.ts` — batch-update `position` для всех событий после drag.

## Список на телефоне (isMobile)

Ниже брейкпоинта `isMobile` список состоит из `TimelineEventSummary`: эра и тип, название и описание (до двух строк), глава. Правки в списке нет: тап открывает `EventDetailPanel` с полной `TimelineEventCard`. Новое событие на телефоне сразу открывается в панели, фокус в названии. Лента на телефоне отключена (перетаскивание требует `TouchSensor` с задержкой).

## Пустые черновики

Создание сразу пишет запись в БД. Если пользователь её покинул, ничего не введя (закрыл карточку, создал следующую, ушёл со страницы), запись удаляется: `useDiscardEmptyDraft` + `isBlankTimelineEvent`. Правки отмечаются по ID события до автосохранения. Поэтому открытие следующего события сохраняет предыдущее с введённым текстом. Пустой черновик удаляется и при закрытии панели (`isViewing` в `useDiscardEmptyDraft`). Закрытие вкладки без ухода со страницы пустую запись не убирает.

## Сбой загрузки

Экран «Ошибка загрузки» — только когда событий нет совсем. Если сорвалось фоновое обновление, загруженные события и карточка, в которой пишет автор, остаются на месте.
