// Окно поиска и замены по книге одно на приложение: кнопки разных экранов открывают его отсюда.
import { useSyncExternalStore } from 'react';

export interface BookSearchInitial {
  query?: string;
  replace?: string;
  mode?: 'search' | 'replace';
}

let open = false;
let revision = 0;
let pendingInitial: BookSearchInitial | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

function set(next: boolean) {
  if (next === open) return;
  open = next;
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const openBookSearch = () => set(true);
export function openBookReplace(initial: BookSearchInitial) {
  pendingInitial = { mode: 'replace', ...initial };
  revision += 1;
  if (!open) set(true);
  else notify();
}
export function closeBookSearch() {
  pendingInitial = null;
  set(false);
}
export const useBookSearchOpen = () => useSyncExternalStore(subscribe, () => open, () => false);
export const useBookSearchRevision = () => useSyncExternalStore(subscribe, () => revision, () => 0);

export function consumeBookSearchInitial(): BookSearchInitial | null {
  const next = pendingInitial;
  pendingInitial = null;
  return next;
}

// Только в памяти: перезагрузку вкладки запрос не переживает и в хранилище не попадает.
const queries = new Map<string, string>();
export const lastQueryOf = (bookId: string) => queries.get(bookId) ?? '';
export const rememberQuery = (bookId: string, query: string) => { queries.set(bookId, query); };

// Открытый редактор забирает замену своей главы или сцены сам — через ту же очередь автосохранения
// и историю отмены, без гонки с фоновой записью.
type OpenEditorReplaceHandler = (kind: 'chapter' | 'draft', id: string, html: string) => boolean;
let openEditorReplace: OpenEditorReplaceHandler | null = null;

export function registerOpenEditorReplace(handler: OpenEditorReplaceHandler): () => void {
  openEditorReplace = handler;
  return () => { if (openEditorReplace === handler) openEditorReplace = null; };
}

export function applyOpenEditorReplace(kind: 'chapter' | 'draft', id: string, html: string): boolean {
  return openEditorReplace?.(kind, id, html) ?? false;
}
