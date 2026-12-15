# Feature: Карта мира

**Маршрут:** `/books/:id/map`

## Компоненты

- `src/pages/Map.tsx` — тулбар с режимами, handlers для локаций/связей/bg-upload; при режиме `stamp` рендерит горизонтальную полосу `.map-strip-btn` между тулбаром и канвасом для выбора типа рельефа.
- `src/components/WorldMap.tsx` — SVG-холст: zoom/pan, пины, связи, popup, mobile bottom sheet.
- `src/components/MapLocationList.tsx` — список локаций справа от холста (десктоп): клавиатурный путь к пинам. Enter — выбрать (в режиме «Место» открывает тот же popup с фокусом в названии, Escape возвращает фокус в список; в режиме «Связь» — выбор концов связи), стрелки — сдвинуть пин на 1% (Shift — 5%, запись через `useDebouncedSave`), «+» вверху — добавить локацию в центре вида, неразмещённые — «+» (разместить кликом) и «◎» (в центр). Штампы с клавиатуры недоступны (декор).

## БД

- Таблица `locations`: `type`, `name`, `role`, `description`, `x` (float 0–1), `y` (float 0–1).
- Таблица `location_connections`: `from_id`, `to_id`, `label`, `style` (road/river/path/border).
- Поле `books.map_bg_url` — публичный URL фона из Storage бакета `map-backgrounds`.
- Миграции: `0007_locations.sql`, `00150_map_connections.sql`.
- Координаты всегда в долях холста (1600×900), пиксели не писать: пин уезжает за край. Старые пиксельные строки пересчитаны миграцией `20261207181000_location_coords_fraction.sql`.
- Слой пустого состояния прозрачен для кликов (кликабельна только карточка): точку клика переводит в доли сам холст. Слой передаётся в `WorldMap` как `children` и центрируется по холсту без списка локаций; карточка гасит `pointerdown`, чтобы нажатие на неё не ставило локацию.
- Карточка пустого состояния ловит клики, поэтому её нет в режиме `stamp` и когда на карте уже есть штампы.
- Точки демо-книги держатся в средней полосе карты: на телефоне карта открывается серединой.

## Режимы карты (MapMode)

| Режим | Действие на холсте | Действие на пине/штампе |
|---|---|---|
| `place` | Клик → создать локацию | Клик → popup редактирования |
| `connect` | Клик → сброс источника | Клик 1 → источник, Клик 2 → создать связь |
| `pan` | Drag → pan | Drag → переместить пин |
| `stamp` | Клик → поставить штамп | Клик → StampPopup; Drag → переместить штамп |

## Связи (CONNECTION_STYLES)

Подпись дороги видна на экране у середины линии (с обводкой для читаемости) и в PNG; без подписи текста нет. Закреплено `WorldMap.connectionLabel.test.tsx`.

`road` — дорога (gold dash) · `river` — река (teal solid) · `path` — тропа (gray dot) · `border` — граница (dark dash)

## Мобиль (< 768px)

- Тулбар: только иконки.
- Popup → bottom sheet при тапе на пин.
- Popup штампа → тоже bottom sheet при тапе на штамп (`StampPopup` принимает `isMobile`, рендерится через общий флаг `isMobile` в `WorldMap.tsx`, а не отдельным дублирующим блоком).
- Панель «Не размещены» → floating badge → bottom sheet.
- Zoom: pinch-to-zoom (два пальца).

## Штампы рельефа (map_stamps)

Добавлено в `0035_map_stamps.sql`. Компоненты: `src/lib/mapStamps.ts`, `src/components/MapStampsLayer.tsx`, `src/components/StampPopup.tsx`.

**Таблица `map_stamps`:** `id`, `book_id`, `user_id`, `type` (text), `x`/`y` (float 0–1), `size` (float, default 1.0).

**10 типов:** `mountain`, `hills`, `forest`, `tree`, `lake`, `desert`, `snow`, `swamp`, `ruins`, `cave`.

- `STAMP_BASE_SCALE = 1.5` — базовый масштаб SVG-иконок (40×32 viewBox).
- `useStamps(bookId)` — React Query хук (QUERY_KEYS.stamps).
- Экспорт PNG (`mapExport.ts`) включает штампы между фоном и связями.

## Storage

Бакет `map-backgrounds` (public read). Путь: `{user_id}/{book_id}/background`. Путь — `mapBackgroundPath` (`books.ts`). Политики INSERT/UPDATE/SELECT/DELETE по первой папке = uid (DELETE — с миграции `20261023000000`). «Убрать фон» и удаление книги удаляют файл (`removeMapBackgroundFile`). При переносе в серию фон копируется в папку новой книги (`copyMapBackground`).
