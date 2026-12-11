// Выбор «проверять орфографию» — в этом браузере. Проверка включается только по согласию:
// пока человек не выбрал или отказался, текст рукописи не уходит в Яндекс.Спеллер (расширение LanguageTool).
const STORAGE_KEY = 'as-spellcheck';
const SPELLCHECK_EVENT = 'as-spellcheck';

type Choice = 'on' | 'off';

// Запасной вариант на случай, когда localStorage не принимает запись:
// выбор всё равно должен действовать до перезагрузки вкладки.
let inMemory: Choice | null = null;

function readChoice(): Choice | null {
  if (inMemory) return inMemory;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === 'on' || stored === 'off' ? stored : null;
  } catch {
    return null;
  }
}

export function isSpellcheckEnabled(): boolean {
  return readChoice() === 'on';
}

export function isSpellcheckUndecided(): boolean {
  return readChoice() === null;
}

export function setSpellcheckEnabled(enabled: boolean): void {
  const choice: Choice = enabled ? 'on' : 'off';
  inMemory = null;
  try {
    localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    inMemory = choice;
  }
  window.dispatchEvent(new Event(SPELLCHECK_EVENT));
}

/** Выход из аккаунта или другой пользователь: согласие давал не он, спросим заново. */
export function forgetSpellcheckChoice(): void {
  inMemory = null;
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* noop */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SPELLCHECK_EVENT));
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
