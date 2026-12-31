// Локальный журнал несохранённого текста глав (localStorage).
// Страховка от всего, что не дошло до сервера: закрытие вкладки, офлайн,
// keepalive-лимит 64 КБ, падение запроса после смены главы.
// `base` — updated_at главы на сервере, поверх которого набран черновик:
// совпадает при следующем открытии → черновик новее сервера и восстанавливается;
// не совпадает → главу правили где-то ещё, черновик уходит в историю версий.

import { containsWhole } from './textContainment';

const PREFIX = 'as-draft:';

export interface ChapterDraft {
  content: string;
  base: string | null;
  savedAt: number;
  /** Цепочка правок (TextAuthor.writer): по ней при запуске узнаём, что очередь отстала от черновика. */
  writer?: string;
}

function isDraft(v: unknown): v is ChapterDraft {
  if (typeof v !== 'object' || v === null) return false;
  const d = v as Record<string, unknown>;
  return typeof d.content === 'string'
    && (d.base === null || typeof d.base === 'string')
    && typeof d.savedAt === 'number';
}

export function readDraft(chapterId: string): ChapterDraft | null {
  try {
    const raw = localStorage.getItem(PREFIX + chapterId);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isDraft(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeDraft(chapterId: string, content: string, base: string | null, writer?: string): void {
  try {
    const draft: ChapterDraft = { content, base, savedAt: Date.now(), ...(writer && { writer }) };
    localStorage.setItem(PREFIX + chapterId, JSON.stringify(draft));
  } catch {
    // Квота или приватный режим: остаётся сетевое сохранение и keepalive.
  }
}

export function clearDraft(chapterId: string): void {
  try { localStorage.removeItem(PREFIX + chapterId); } catch { /* noop */ }
}

export function hasDrafts(): boolean {
  if (lostInMemory.size > 0) return true;
  try {
    return Object.keys(localStorage).some((k) => k.startsWith(PREFIX));
  } catch {
    return false;
  }
}

/** Черновики глав на их основном месте: без отложенных, копий и записей других сущностей. */
export function listDrafts(): { chapterId: string; draft: ChapterDraft }[] {
  const found: { chapterId: string; draft: ChapterDraft }[] = [];
  try {
    for (const key of Object.keys(localStorage)) {
      const chapterId = key.startsWith(PREFIX) ? key.slice(PREFIX.length) : '';
      if (!chapterId || chapterId.includes(':')) continue;
      const draft = readDraft(chapterId);
      if (draft) found.push({ chapterId, draft });
    }
  } catch { /* нет доступа к localStorage */ }
  return found;
}

// ── Черновик, разошедшийся с сервером ────────────────────────────
// Пока он не лёг в «Версии», лежит под своим ключом: на основном месте его переписал бы
// следующий набор. Префикс `as-draft:` — чтобы выход из аккаунта спрашивал о нём и стирал.
const ASIDE_PREFIX = `${PREFIX}conflict:`;

/** false — переложить не вышло (квота, приватный режим): черновик остался на месте. */
export function setDraftAside(chapterId: string, draft: ChapterDraft): boolean {
  try {
    localStorage.setItem(`${ASIDE_PREFIX}${chapterId}:${draft.savedAt}`, JSON.stringify(draft));
    if (readDraft(chapterId)?.content === draft.content) localStorage.removeItem(PREFIX + chapterId);
    return true;
  } catch {
    return false;
  }
}

export function listDraftsAside(chapterId: string): { key: string; draft: ChapterDraft }[] {
  const found: { key: string; draft: ChapterDraft }[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(`${ASIDE_PREFIX}${chapterId}:`)) continue;
      const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (isDraft(parsed)) found.push({ key, draft: parsed });
    }
  } catch { /* повреждённая запись или нет доступа */ }
  return found.sort((a, b) => a.draft.savedAt - b.draft.savedAt);
}

export function forgetDraftAside(key: string): void {
  try { localStorage.removeItem(key); } catch { /* noop */ }
}

// ── Текст, которому некуда вернуться (L-17) ──────────────────────
// Книга стала недоступна (отозвали доступ или удалили), а здесь остался неотправленный текст.
// Лежит на устройстве, пока автор не уберёт его сам. Префикс `as-draft:` — чтобы выход из
// аккаунта спрашивал о нём и стирал вместе с черновиками.

const LOST_PREFIX = `${PREFIX}lost:`;
export const LOST_TEXT_EVENT = 'as-lost-text';

export interface LostText {
  /** id главы, свободной сцены, заметки, персонажа, события, места или статьи. */
  id: string;
  bookId: string;
  kind: 'chapter' | 'scene' | 'note' | 'character' | 'event' | 'location' | 'article';
  title: string;
  content: string;
  savedAt: number;
  /** Ключ копии: у одной главы их несколько, если в разных вкладках разный текст. */
  key: string;
  /** Вкладка, записавшая копию. */
  tab?: string;
}

const TAB = Math.random().toString(36).slice(2, 8);

// Только то, что не приняло localStorage (квота, приватный режим): хотя бы до закрытия вкладки.
const lostInMemory = new Map<string, LostText>();

const notifyLostChanged = () => window.dispatchEvent(new Event(LOST_TEXT_EVENT));

function readLost(key: string): LostText | null {
  try {
    const record = JSON.parse(localStorage.getItem(key) ?? 'null') as LostText | null;
    return record && typeof record.content === 'string' ? { ...record, key } : null;
  } catch {
    return null;
  }
}

// Своя копия обновляется на месте. Чужую (другой вкладки) заменяем, только если наш текст
// содержит её целиком, иначе кладём рядом.
function lostKeyFor(id: string, content: string): string {
  const key = LOST_PREFIX + id;
  const there = lostInMemory.get(key) ?? readLost(key);
  return !there || there.tab === TAB || containsWhole(content, there.content) ? key : `${key}:${TAB}`;
}

/**
 * Бросает, если на диск записать не удалось: вызывающий не должен удалять запись outbox и
 * черновик — это единственные копии, которые переживут перезагрузку.
 */
export function keepLostText(text: Omit<LostText, 'savedAt' | 'key' | 'tab'>): void {
  const key = lostKeyFor(text.id, text.content);
  const record: LostText = { ...text, savedAt: Date.now(), key, tab: TAB };
  try {
    localStorage.setItem(key, JSON.stringify(record));
    lostInMemory.delete(key);
  } catch (e) {
    lostInMemory.set(key, record);
    throw e;
  } finally {
    notifyLostChanged();
  }
}

export function listLostTexts(): LostText[] {
  const found = new Map<string, LostText>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(LOST_PREFIX)) continue;
      const record = readLost(key);
      if (record) found.set(key, record);
    }
  } catch { /* нет доступа */ }
  for (const [key, record] of lostInMemory) found.set(key, record);
  return [...found.values()].sort((a, b) => a.savedAt - b.savedAt);
}

export function forgetLostText(key: string): void {
  lostInMemory.delete(key);
  try { localStorage.removeItem(key); } catch { /* noop */ }
  notifyLostChanged();
}

export function clearAllDrafts(): void {
  lostInMemory.clear();
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  } catch { /* noop */ }
  if (typeof window !== 'undefined') notifyLostChanged();
}

export type DraftDecision =
  | { kind: 'none' }
  | { kind: 'restore'; draft: ChapterDraft }
  | { kind: 'conflict'; draft: ChapterDraft };

export function decideDraft(
  draft: ChapterDraft | null,
  serverContent: string,
  serverUpdatedAt: string | null,
): DraftDecision {
  if (!draft || draft.content === serverContent) return { kind: 'none' };
  if (draft.base !== null && draft.base === serverUpdatedAt) return { kind: 'restore', draft };
  return { kind: 'conflict', draft };
}
