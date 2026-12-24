# Feature: Заметки

**Маршрут:** `/books/:id/notes`

## Компоненты

- `src/pages/Notes.tsx` — UI: поиск, форма создания, DnD-карточки.
- `src/lib/notes.ts` — CRUD заметок + `reorderNotes`.
- `src/lib/useNoteMutations.ts` — mutation-хук: `onAdd`, `onUpdate`, `onDelete`, `onReorder` + `isSaving`. Единственный путь мутаций заметок — и для `Notes.tsx`, и для `RightPanel` (панель передаёт `chapterId` в `onAdd`).
- `src/lib/useCreateOnMount.ts` — хук «создать сразу при переходе» (`?create=true` в URL).
- `src/components/RightPanel.tsx` — заметки главы в правой панели редактора. Добавление: «+» в шапке, CTA в пустом состоянии и пунктирная кнопка `.rp-add-note` под списком, когда заметки уже есть и ни одна не открыта на создание/редактирование.
- `src/lib/useAutoResize.ts` — авторост полей ввода заметок (`.input--textarea`): от `rows` до 240px, дальше прокрутка внутри поля. Во всех 4 полях: создание/редактирование в панели и на странице.

## БД

- Таблица `notes`. Поля: `id`, `user_id`, `book_id`, `chapter_id` (nullable, привязка к главе), `kind`, `text`, `custom_label`, `custom_color`, `position`, `created_at`.

## Виды заметок (`NoteKind`)

`idea | question | todo | important | custom`

- `custom` — пользовательский вид: произвольный `custom_label` и `custom_color` (одно из базовых значений NoteKind как ключ к CSS-переменной).

## CSS-переменные цветов

`--note-idea`, `--note-question`, `--note-todo`, `--note-important` (и `-soft` варианты для фона). У светлой темы свои значения; контраст подписи на подложке (≥ 4.5) проверяет `src/styles/themeColors.test.ts`.

## Функции

- Создание заметки с выбором вида.
- Inline-редактирование текста.
- Клик мимо окна, «×» и Escape при изменённом тексте сначала спрашивают «Закрыть без сохранения?»; кнопка «Отмена» закрывает без вопроса.
- Сбой фонового обновления не прячет страницу и набираемую заметку: экран ошибки — только когда показать нечего или книга больше недоступна.
- Привязка к главе через `chapter_id`.
- Drag-and-drop сортировка через `@dnd-kit/sortable` (`rectSortingStrategy`). После drop — batch-update `position` через `reorderNotes`.
- Удаление с подтверждением (`ConfirmDialog`).
- Данные через `@tanstack/react-query` (хук `useNotes` из `queries.ts`).

## Поиск и переход в главу

Поле «Поиск по заметкам» ищет по тексту и названию своего типа без учёта регистра и «ё», поверх фильтров по главе и типу. Если новая заметка не подходит под выбранный тип или поиск, они сбрасываются, чтобы её было видно сразу. Название главы в карточке и в окне заметки — ссылка `/books/:id/editor?chapter=…`.
