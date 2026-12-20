/**
 * Клавиши из открытого списка `<select>` не должны доходить до страницы.
 *
 * Стилизованный список (`appearance: base-select`) живёт в DOM, и без этого первый
 * Escape закрывал бы вместе со списком диалог под ним. Системный список клавиши
 * странице не отдавал — возвращаем то же поведение. Отмены (`preventDefault`) нет:
 * стрелки, Enter и Escape внутри списка обрабатывает браузер.
 * Ctrl и ⌘ проходят, чтобы работало сохранение.
 */
export function keepSelectPickerKeys() {
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLOptionElement && !e.ctrlKey && !e.metaKey) e.stopImmediatePropagation();
  }, true);
}
