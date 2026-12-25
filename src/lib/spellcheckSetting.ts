// Выбор «проверять орфографию» — в этом браузере. Проверка включается только по согласию:
// пока человек не выбрал или отказался, текст рукописи не уходит в Яндекс.Спеллер (расширение LanguageTool).
const STORAGE_KEY = 'as-spellcheck';
const SPELLCHECK_EVENT = 'as-spellcheck';

type Choice = 'on' | 'off';

// Запасной вариант на случай, когда localStorage не принимает запись:
// выбор всё равно должен действовать до перезагрузки вкладки.
let inMemory: Choice | null = null;

// Ответ вошедшего человека хранится и отдельно, под его id: выход стирает общий выбор, чтобы за
// него не отвечал следующий, а сам он, вернувшись, второй раз на вопрос не отвечает.
let owner: string | null = null;
const ownKey = (userId: string) => `${STORAGE_KEY}:${userId}`;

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
    if (owner) localStorage.setItem(ownKey(owner), choice);
  } catch {
    inMemory = choice;
  }
  window.dispatchEvent(new Event(SPELLCHECK_EVENT));
}

/** Вошёл этот человек: вернуть его прежний ответ, а данный до обновления — записать за ним. */
export function adoptSpellcheckOwner(userId: string): void {
  owner = userId;
  try {
    const current = localStorage.getItem(STORAGE_KEY);
    const own = localStorage.getItem(ownKey(userId));
    if (current) localStorage.setItem(ownKey(userId), current);
    else if (own) {
      localStorage.setItem(STORAGE_KEY, own);
      window.dispatchEvent(new Event(SPELLCHECK_EVENT));
    }
  } catch { /* хранилище недоступно: спросим заново */ }
}

/** Выход из аккаунта или другой пользователь: согласие давал не он, спросим заново. */
export function forgetSpellcheckChoice(): void {
  inMemory = null;
  owner = null;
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
