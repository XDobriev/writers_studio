import { vi, describe, it, expect, beforeEach } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('./supabase', () => ({ supabase: { rpc, from: vi.fn() } }));

import { QueryClient } from '@tanstack/react-query';
import { listDeletedChapters, purgeDeletedChapter, restoreDeletedChapter } from './deletedChapters';
import { QUERY_KEYS } from './queries';

const row = { id: 't1', chapter_id: 'c1', title: 'Глава 2', words: 40, deleted_at: '2026-12-12T10:00:00Z' };

function watchedClient(keys: readonly (readonly unknown[])[]) {
  const client = new QueryClient();
  for (const key of keys) client.setQueryData(key, 'старое');
  return { client, stale: (key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated };
}

beforeEach(() => rpc.mockReset());

describe('listDeletedChapters', () => {
  it('переводит строки RPC в поля клиента', async () => {
    rpc.mockResolvedValue({ data: [row], error: null });
    await expect(listDeletedChapters('b1')).resolves.toEqual([
      { id: 't1', chapterId: 'c1', title: 'Глава 2', words: 40, deletedAt: '2026-12-12T10:00:00Z' },
    ]);
    expect(rpc).toHaveBeenCalledWith('list_deleted_chapters', { p_book: 'b1' });
  });

  it('оборванный fetch — это «нет сети», а не неизвестная ошибка', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'TypeError: Failed to fetch', code: '' } });
    await expect(listDeletedChapters('b1')).rejects.toMatchObject({ code: 'offline' });
  });
});

describe('restoreDeletedChapter', () => {
  const keys = [
    QUERY_KEYS.chapters('b1'),
    QUERY_KEYS.chapterContent('c1'),
    QUERY_KEYS.deletedChapters('b1'),
    QUERY_KEYS.notes('b1'),
    QUERY_KEYS.timelineEvents('b1'),
    QUERY_KEYS.relationshipEvents('b1'),
    QUERY_KEYS.chapterPovMap('b1'),
    QUERY_KEYS.book('b1'),
  ] as const;

  it('после возврата сбрасывает всё, что зависит от главы', async () => {
    rpc.mockResolvedValue({ data: 'c1', error: null });
    const { client, stale } = watchedClient(keys);
    await restoreDeletedChapter(client, 'b1', 't1');
    expect(rpc).toHaveBeenCalledWith('restore_deleted_chapter', { p_id: 't1' });
    for (const key of keys) expect(stale(key), String(key)).toBe(true);
  });

  it.each(['not_found', 'chapter_exists'] as const)('отказ «%s» получает свой код и обновляет список', async (code) => {
    rpc.mockResolvedValue({ data: null, error: { message: code, code: 'P0001' } });
    const { client, stale } = watchedClient([QUERY_KEYS.deletedChapters('b1')]);
    await expect(restoreDeletedChapter(client, 'b1', 't1')).rejects.toMatchObject({ code });
    expect(stale(QUERY_KEYS.deletedChapters('b1'))).toBe(true);
  });
});

describe('purgeDeletedChapter', () => {
  it('удаляет навсегда и обновляет список', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const { client, stale } = watchedClient([QUERY_KEYS.deletedChapters('b1')]);
    await purgeDeletedChapter(client, 'b1', 't1');
    expect(rpc).toHaveBeenCalledWith('purge_deleted_chapter', { p_id: 't1' });
    expect(stale(QUERY_KEYS.deletedChapters('b1'))).toBe(true);
  });

  it('forbidden объясняет, кто может удалить навсегда', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'forbidden', code: '42501' } });
    await expect(purgeDeletedChapter(new QueryClient(), 'b1', 't1')).rejects.toMatchObject({
      code: 'forbidden',
      message: 'Удалить навсегда может только владелец книги.',
    });
  });
});
