// Окно поиска и замены по книге одно на приложение: кнопки разных экранов открывают его отсюда.
import { useSyncExternalStore } from 'react';

export interface BookSearchInitial {
  query?: string;
  replace?: string;
  mode?: 'search' | 'replace';
}

let open = false;
let revision = 0;
let initial: BookSearchInitial | null = null;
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

export function openBookSearch() {
  if (open) return;
  initial = null;
  revision += 1;
  set(true);
}
export function openBookReplace(next: BookSearchInitial) {
  initial = { mode: 'replace', ...next };
  revision += 1;
  if (!open) set(true);
  else notify();
}
export function closeBookSearch() {
  initial = null;
  set(false);
}
export const useBookSearchOpen = () => useSyncExternalStore(subscribe, () => open, () => false);
export const useBookSearchRevision = () => useSyncExternalStore(subscribe, () => revision, () => 0);
export const getBookSearchInitial = (): BookSearchInitial | null => initial;

// Только в памяти: перезагрузку вкладки запрос не переживает и в хранилище не попадает.
const queries = new Map<string, string>();
export const lastQueryOf = (bookId: string) => queries.get(bookId) ?? '';
export const rememberQuery = (bookId: string, query: string) => { queries.set(bookId, query); };

// Открытый редактор забирает замену своей главы или сцены сам — через ту же очередь автосохранения
// и историю отмены, без гонки с фоновой записью.
// 'stale' — редактор держит эту главу, но её текст уже не тот, по которому искали: не трогаем нигде.
export type OpenEditorReplaceOutcome = 'applied' | 'stale' | false;
type OpenEditorReplaceHandler = (
  kind: 'chapter' | 'draft', id: string, html: string, foundIn: string,
) => OpenEditorReplaceOutcome;
let openEditorReplace: OpenEditorReplaceHandler | null = null;

export function registerOpenEditorReplace(handler: OpenEditorReplaceHandler): () => void {
  openEditorReplace = handler;
  return () => { if (openEditorReplace === handler) openEditorReplace = null; };
}

export function applyOpenEditorReplace(
  kind: 'chapter' | 'draft', id: string, html: string, foundIn: string,
): OpenEditorReplaceOutcome {
  return openEditorReplace?.(kind, id, html, foundIn) ?? false;
}

// Координация с активным useChapterAutosave на странице редактора:
// сброс очередей до чтения/замены и синхронизация опорных версий/очереди после замены.
export interface BookAutosaveBridge {
  flush(): Promise<void>;
  syncSaved(kind: 'chapter' | 'draft', id: string, saved: { content: string; updatedAt: string; words: number }): void;
  syncQueued(
    kind: 'chapter' | 'draft',
    id: string,
    queued: { content: string; words: number; baseUpdatedAt: string | null; baseContent: string | null },
  ): Promise<void> | void;
}

const autosaveBridges = new Map<string, Set<BookAutosaveBridge>>();

export function registerBookAutosaveBridge(bookId: string, bridge: BookAutosaveBridge): () => void {
  let set = autosaveBridges.get(bookId);
  if (!set) { set = new Set(); autosaveBridges.set(bookId, set); }
  set.add(bridge);
  return () => {
    set.delete(bridge);
    if (set.size === 0) autosaveBridges.delete(bookId);
  };
}

export async function flushBookAutosave(bookId: string): Promise<void> {
  const bridges = [...(autosaveBridges.get(bookId) ?? [])];
  await Promise.allSettled(bridges.map((b) => b.flush()));
}

export function notifyBookAutosaveSaved(
  bookId: string,
  kind: 'chapter' | 'draft',
  id: string,
  saved: { content: string; updatedAt: string; words: number },
): void {
  for (const bridge of autosaveBridges.get(bookId) ?? []) bridge.syncSaved(kind, id, saved);
}

export async function notifyBookAutosaveQueued(
  bookId: string,
  kind: 'chapter' | 'draft',
  id: string,
  queued: { content: string; words: number; baseUpdatedAt: string | null; baseContent: string | null },
): Promise<void> {
  const bridges = [...(autosaveBridges.get(bookId) ?? [])];
  await Promise.allSettled(bridges.map((b) => b.syncQueued(kind, id, queued)));
}
