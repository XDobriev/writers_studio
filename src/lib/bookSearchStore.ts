// Окно поиска по книге одно на приложение: кнопки разных экранов открывают его отсюда.
import { useSyncExternalStore } from 'react';

let open = false;
const listeners = new Set<() => void>();

function set(next: boolean) {
  if (next === open) return;
  open = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const openBookSearch = () => set(true);
export const closeBookSearch = () => set(false);
export const useBookSearchOpen = () => useSyncExternalStore(subscribe, () => open, () => false);

// Только в памяти: перезагрузку вкладки запрос не переживает и в хранилище не попадает.
const queries = new Map<string, string>();
export const lastQueryOf = (bookId: string) => queries.get(bookId) ?? '';
export const rememberQuery = (bookId: string, query: string) => { queries.set(bookId, query); };
