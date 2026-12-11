// Локальный журнал несохранённого текста глав (localStorage).
// Страховка от всего, что не дошло до сервера: закрытие вкладки, офлайн,
// keepalive-лимит 64 КБ, падение запроса после смены главы.
// `base` — updated_at главы на сервере, поверх которого набран черновик:
// совпадает при следующем открытии → черновик новее сервера и восстанавливается;
// не совпадает → главу правили где-то ещё, черновик уходит в историю версий.

const PREFIX = 'as-draft:';

export interface ChapterDraft {
  content: string;
  base: string | null;
  savedAt: number;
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

export function writeDraft(chapterId: string, content: string, base: string | null): void {
  try {
    const draft: ChapterDraft = { content, base, savedAt: Date.now() };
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

// ── Текст, которому некуда вернуться (L-17) ──────────────────────
// Книга стала недоступна (отозвали доступ или удалили), а здесь остался неотправленный текст.
// Лежит на устройстве, пока автор не уберёт его сам. Префикс `as-draft:` — чтобы выход из
// аккаунта спрашивал о нём и стирал вместе с черновиками.

const LOST_PREFIX = `${PREFIX}lost:`;
export const LOST_TEXT_EVENT = 'as-lost-text';

export interface LostText {
  /** id главы, свободной сцены, заметки, персонажа или события. */
  id: string;
  bookId: string;
  kind: 'chapter' | 'scene' | 'note' | 'character' | 'event';
  title: string;
  content: string;
  savedAt: number;
}

// Только то, что не приняло localStorage (квота, приватный режим): хотя бы до закрытия вкладки.
const lostInMemory = new Map<string, LostText>();

const notifyLostChanged = () => window.dispatchEvent(new Event(LOST_TEXT_EVENT));

/**
 * Бросает, если на диск записать не удалось: вызывающий не должен удалять запись outbox и
 * черновик — это единственные копии, которые переживут перезагрузку.
 */
export function keepLostText(text: Omit<LostText, 'savedAt'>): void {
  const record: LostText = { ...text, savedAt: Date.now() };
  try {
    localStorage.setItem(LOST_PREFIX + text.id, JSON.stringify(record));
    lostInMemory.delete(text.id);
  } catch (e) {
    lostInMemory.set(text.id, record);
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
      const record = JSON.parse(localStorage.getItem(key) ?? 'null') as LostText | null;
      if (record && typeof record.content === 'string') found.set(record.id, record);
    }
  } catch { /* повреждённая запись или нет доступа */ }
  for (const [id, record] of lostInMemory) found.set(id, record);
  return [...found.values()].sort((a, b) => a.savedAt - b.savedAt);
}

export function forgetLostText(id: string): void {
  lostInMemory.delete(id);
  try { localStorage.removeItem(LOST_PREFIX + id); } catch { /* noop */ }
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
