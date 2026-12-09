// @vitest-environment jsdom
// Офлайн-перестановка заметок: note_update с одним position отправляется через reorderNotes,
// а записи старых версий (вид и текст целиком) по-прежнему идут через updateNote.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

const net = vi.hoisted(() => ({ updateNote: vi.fn(), reorderNotes: vi.fn() }));
vi.mock('./supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } } }));
vi.mock('./notes', () => ({
  createNote: vi.fn(),
  deleteNote: vi.fn(),
  updateNote: (...a: unknown[]) => net.updateNote(...a),
  reorderNotes: (...a: unknown[]) => net.reorderNotes(...a),
}));

import { replayOutboxItem } from './offlineSync';
import { clearOfflineStore, getOutboxItem, listOutboxItems } from './offlineStore';
import { offlineNotes } from './offlineEntities';

const ctx = () => ({ userId: 'u1', pendingChapterCreateIds: new Set<string>(), queryClient: new QueryClient() });

beforeEach(async () => {
  await clearOfflineStore();
  net.updateNote.mockReset();
  net.reorderNotes.mockReset();
});

describe('note_update с позицией', () => {
  it('перестановка уходит через reorderNotes, текст не трогается', async () => {
    await offlineNotes.queueUpdate('b1', 'n1', { patch: { position: 3 } });
    const [item] = await listOutboxItems('b1');
    expect(await replayOutboxItem(item, ctx())).toBe('note');
    expect(net.reorderNotes).toHaveBeenCalledWith([{ id: 'n1', position: 3 }]);
    expect(net.updateNote).not.toHaveBeenCalled();
    expect(await listOutboxItems('b1')).toHaveLength(0);
  });

  it('старая запись с видом и текстом без position отправляется как раньше', async () => {
    await offlineNotes.queueUpdate('b1', 'n1', { patch: { kind: 'idea', text: 'Т', custom_label: null, custom_color: null } });
    const [item] = await listOutboxItems('b1');
    await replayOutboxItem(item, ctx());
    expect(net.updateNote).toHaveBeenCalledWith('n1', 'idea', 'Т', undefined, undefined, undefined);
    expect(net.reorderNotes).not.toHaveBeenCalled();
  });

  it('перестановка созданной офлайн заметки вливается в note_create, не затирая текст', async () => {
    await offlineNotes.queueCreate('b1', { id: 'n2', kind: 'todo', text: 'Текст', position: 0, custom_label: null, custom_color: null, chapter_id: null });
    await offlineNotes.queueUpdate('b1', 'n2', { patch: { position: 4 } });
    const item = await getOutboxItem(offlineNotes.key('n2'));
    expect(item?.kind).toBe('note_create');
    if (item?.kind === 'note_create') {
      expect(item.payload.position).toBe(4);
      expect(item.payload.text).toBe('Текст');
      expect(item.payload.kind).toBe('todo');
    }
  });
});
