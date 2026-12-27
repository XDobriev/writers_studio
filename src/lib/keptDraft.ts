import { useCallback, useEffect, useReducer, useRef } from 'react';
import { registerOfflineClearHook } from './offlineStore';

/**
 * Недописанное переживает закрытие формы не по воле автора: другую главу, шторку телефона, другой раздел.
 * Хранится в памяти вкладки (перезагрузку не переживает) по ключу: набранное для одной главы не попадает в другую.
 */
const kept = new Map<string, unknown>();
// Вышли из аккаунта: следующему за этим компьютером чужое недописанное не достаётся.
registerOfflineClearHook(() => kept.clear());

/** `empty` и `isBlank` — постоянные, вне компонента. Черновик, где терять нечего, забывается при уходе с ключа. */
export function useKeptDraft<T extends object>(key: string, empty: T, isBlank: (draft: T) => boolean) {
  const [, render] = useReducer((n: number) => n + 1, 0);
  const draft = (kept.get(key) as T | undefined) ?? empty;

  const patch = useCallback((next: Partial<T>) => {
    kept.set(key, { ...((kept.get(key) as T | undefined) ?? empty), ...next });
    render();
  }, [key, empty]);
  const reset = useCallback(() => { kept.delete(key); render(); }, [key]);

  const blankRef = useRef(isBlank);
  useEffect(() => () => {
    const last = kept.get(key) as T | undefined;
    if (last && blankRef.current(last)) kept.delete(key);
  }, [key]);

  return { draft, patch, reset };
}
