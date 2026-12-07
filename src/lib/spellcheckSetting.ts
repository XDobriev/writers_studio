// Выбор «проверять орфографию» — в этом браузере. Пока проверка выключена,
// текст рукописи не уходит в Яндекс.Спеллер (расширение LanguageTool).
const STORAGE_KEY = 'as-spellcheck';
export const SPELLCHECK_EVENT = 'as-spellcheck';

// Запасной вариант на случай, когда localStorage не принимает запись:
// выключение всё равно должно действовать до перезагрузки вкладки.
let offInMemory = false;

export function isSpellcheckEnabled(): boolean {
  if (offInMemory) return false;
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setSpellcheckEnabled(enabled: boolean): void {
  offInMemory = false;
  try {
    if (enabled) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, 'off');
  } catch {
    offInMemory = !enabled;
  }
  window.dispatchEvent(new Event(SPELLCHECK_EVENT));
}

/** Изменение выбора в этой вкладке или в другой (`storage`). Возвращает отписку. */
export function onSpellcheckChange(listener: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === null) listener();
  };
  window.addEventListener(SPELLCHECK_EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(SPELLCHECK_EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}
