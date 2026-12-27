// @vitest-environment jsdom
import { vi, describe, it, expect, beforeEach } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('./supabase', () => ({ supabase: { rpc, from: vi.fn() } }));

import { QueryClient } from '@tanstack/react-query';
import {
  deleteChapterQuestion,
  hasRestorableAnchor,
  listDeletedChapters,
  purgeDeletedChapter,
  restoreDeletedChapter,
} from './deletedChapters';
import { offlineChapters } from './offlineEntities';
import { replayOutboxItem } from './offlineSync';
import { clearOfflineStore, getOutboxItem, isOutboxKeyHeld, keepDeleteForNextLaunch, upsertOutboxItem } from './offlineStore';
import { QUERY_KEYS } from './queries';

const row = {
  id: 't1',
  chapter_id: 'c1',
  title: 'Глава 2',
  words: 40,
  deleted_at: '2026-12-12T10:00:00Z',
  prev_chapter_id: 'c0',
  next_chapter_id: 'c2',
};

function watchedClient(keys: readonly (readonly unknown[])[]) {
  const client = new QueryClient();
  for (const key of keys) client.setQueryData(key, 'старое');
  return { client, stale: (key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated };
}

beforeEach(async () => {
  rpc.mockReset();
  await clearOfflineStore();
});

describe('listDeletedChapters', () => {
  it('переводит строки RPC в поля клиента, включая соседей', async () => {
    rpc.mockResolvedValue({ data: [row], error: null });
    await expect(listDeletedChapters('b1')).resolves.toEqual([
      {
        id: 't1',
        chapterId: 'c1',
        title: 'Глава 2',
        words: 40,
        deletedAt: '2026-12-12T10:00:00Z',
        prevChapterId: 'c0',
        nextChapterId: 'c2',
      },
    ]);
    expect(rpc).toHaveBeenCalledWith('list_deleted_chapters', { p_book: 'b1' });
  });

  it('оборванный fetch — это «нет сети», а не неизвестная ошибка', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'TypeError: Failed to fetch', code: '' } });
    await expect(listDeletedChapters('b1')).rejects.toMatchObject({ code: 'offline' });
  });
});

describe('hasRestorableAnchor', () => {
  it('истина, если жив хотя бы один сосед или книга пуста', () => {
    expect(hasRestorableAnchor({ prevChapterId: 'c0', nextChapterId: 'c2' }, [{ id: 'c0' }])).toBe(true);
    expect(hasRestorableAnchor({ prevChapterId: 'c0', nextChapterId: 'c2' }, [{ id: 'c2' }])).toBe(true);
    expect(hasRestorableAnchor({ prevChapterId: null, nextChapterId: null }, [])).toBe(true);
  });

  it('ложь, если в книге есть главы, но ни одного прежнего соседа уже нет', () => {
    expect(hasRestorableAnchor({ prevChapterId: 'c0', nextChapterId: 'c2' }, [{ id: 'c9' }])).toBe(false);
    expect(hasRestorableAnchor({ prevChapterId: null, nextChapterId: null }, [{ id: 'c9' }])).toBe(false);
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

  it('передаёт p_position, когда автор выбрал место вручную', async () => {
    rpc.mockResolvedValue({ data: 'c1', error: null });
    const { client } = watchedClient(keys);
    await restoreDeletedChapter(client, 'b1', 't1', 2);
    expect(rpc).toHaveBeenCalledWith('restore_deleted_chapter', { p_id: 't1', p_position: 2 });
  });

  it('передаёт p_require_anchor, когда клиент просит вернуть к прежним соседям', async () => {
    rpc.mockResolvedValue({ data: 'c1', error: null });
    const { client } = watchedClient(keys);
    await restoreDeletedChapter(client, 'b1', 't1', undefined, { requireAnchor: true });
    expect(rpc).toHaveBeenCalledWith('restore_deleted_chapter', { p_id: 't1', p_position: null, p_require_anchor: true });
  });

  it.each(['not_found', 'chapter_exists', 'anchor_missing'] as const)(
    'отказ «%s» получает свой код и обновляет и корзину, и список глав',
    async (code) => {
      rpc.mockResolvedValue({ data: null, error: { message: code, code: 'P0001' } });
      const { client, stale } = watchedClient([QUERY_KEYS.deletedChapters('b1'), QUERY_KEYS.chapters('b1')]);
      await expect(restoreDeletedChapter(client, 'b1', 't1')).rejects.toMatchObject({ code });
      expect(stale(QUERY_KEYS.deletedChapters('b1'))).toBe(true);
      expect(stale(QUERY_KEYS.chapters('b1'))).toBe(true);
    },
  );

  const unsentDelete = {
    id: offlineChapters.key('c1'),
    kind: 'chapter_delete' as const,
    entityId: 'c1',
    bookId: 'b1',
    queuedAt: 1,
    unsent: { patch: { content: '<p>офлайн-абзац</p>' }, baseUpdatedAt: '2026-12-01T00:00:00Z', baseContent: '<p>было</p>' },
  };
  const requeued = { kind: 'chapter_update', patch: unsentDelete.unsent.patch, baseUpdatedAt: '2026-12-01T00:00:00Z', baseContent: '<p>было</p>' };

  it('неотправленный текст из удаления после возврата уходит правкой главы, а не пропадает', async () => {
    await upsertOutboxItem(unsentDelete);
    rpc.mockResolvedValue({ data: 'c1', error: null });
    const { client } = watchedClient(keys);
    await restoreDeletedChapter(client, 'b1', 't1', undefined, { chapterId: 'c1' });
    expect(await getOutboxItem(offlineChapters.key('c1'))).toMatchObject(requeued);
  });

  it('пока идёт возврат, текст лежит в очереди (переживёт закрытие вкладки), но не отправляется', async () => {
    await upsertOutboxItem(unsentDelete);
    const { client } = watchedClient(keys);
    const replay = async () => {
      const item = await getOutboxItem(offlineChapters.key('c1'));
      return replayOutboxItem(item!, { userId: 'u1', pendingChapterCreateIds: new Set(), queryClient: client });
    };
    let during: unknown = 'not-checked';
    let replayed: unknown = 'not-checked';
    rpc.mockImplementation(async () => {
      during = await getOutboxItem(offlineChapters.key('c1'));
      replayed = await replay();
      return { data: 'c1', error: null };
    });
    await restoreDeletedChapter(client, 'b1', 't1', undefined, { chapterId: 'c1' });
    expect(during).toMatchObject(requeued);
    expect(replayed).toBeNull();
    expect(isOutboxKeyHeld(offlineChapters.key('c1'))).toBe(false);
  });

  it('упавший запрос возврата не оставляет правку придержанной навсегда', async () => {
    await upsertOutboxItem(unsentDelete);
    rpc.mockRejectedValue(new Error('boom'));
    const { client } = watchedClient(keys);
    await expect(restoreDeletedChapter(client, 'b1', 't1', undefined, { chapterId: 'c1' })).rejects.toThrow('boom');
    expect(isOutboxKeyHeld(offlineChapters.key('c1'))).toBe(false);
  });

  it('при отказе возврата неотправленный текст остаётся в очереди правкой, а удаление не повторяется', async () => {
    await upsertOutboxItem(unsentDelete);
    rpc.mockResolvedValue({ data: null, error: { message: 'not_found', code: 'P0002' } });
    const { client } = watchedClient(keys);
    await expect(restoreDeletedChapter(client, 'b1', 't1', undefined, { chapterId: 'c1' })).rejects.toMatchObject({ code: 'not_found' });
    expect(await getOutboxItem(offlineChapters.key('c1'))).toMatchObject(requeued);
  });

  it('текст главы из неподтверждённого создания досылается с заведомо старой отметкой', async () => {
    await upsertOutboxItem({
      id: offlineChapters.key('c1'),
      kind: 'chapter_delete',
      entityId: 'c1',
      bookId: 'b1',
      queuedAt: 1,
      unsentCreate: { id: 'c1', title: 'Глава', content: '<p>черновик</p>', position: 0, words: 1, status: 'draft', synopsis: '' },
    });
    rpc.mockResolvedValue({ data: 'c1', error: null });
    const { client } = watchedClient(keys);
    await restoreDeletedChapter(client, 'b1', 't1', undefined, { chapterId: 'c1' });
    expect(await getOutboxItem(offlineChapters.key('c1'))).toMatchObject({
      kind: 'chapter_update', patch: { content: '<p>черновик</p>' }, baseUpdatedAt: '1970-01-01T00:00:00.000Z',
    });
  });

  it('убирает зависший chapter_delete из outbox, чтобы фоновый синк не удалил возвращённую главу снова', async () => {
    await upsertOutboxItem({
      id: offlineChapters.key('c1'),
      kind: 'chapter_delete',
      entityId: 'c1',
      bookId: 'b1',
      queuedAt: 1,
    });
    await upsertOutboxItem({
      id: offlineChapters.key('c2'),
      kind: 'chapter_delete',
      entityId: 'c2',
      bookId: 'b1',
      queuedAt: 2,
    });
    rpc.mockResolvedValue({ data: 'c1', error: null });
    const { client } = watchedClient(keys);
    await restoreDeletedChapter(client, 'b1', 't1');
    expect(await getOutboxItem(offlineChapters.key('c1'))).toBeNull();
    expect(await getOutboxItem(offlineChapters.key('c2'))).not.toBeNull();
  });

  it('при известном chapterId убирает chapter_delete из outbox ДО отправки RPC восстановления', async () => {
    await upsertOutboxItem({
      id: offlineChapters.key('c1'),
      kind: 'chapter_delete',
      entityId: 'c1',
      bookId: 'b1',
      queuedAt: 1,
    });
    let outboxDuringRpc: unknown = 'not-checked';
    rpc.mockImplementation(async () => {
      outboxDuringRpc = await getOutboxItem(offlineChapters.key('c1'));
      return { data: 'c1', error: null };
    });
    const { client } = watchedClient(keys);
    await restoreDeletedChapter(client, 'b1', 't1', undefined, { requireAnchor: true, chapterId: 'c1' });
    expect(outboxDuringRpc).toBeNull();
  });

  it('B-61: убирает синхронную запись as-draft:delete:chapter:* даже без chapter_delete в outbox', async () => {
    keepDeleteForNextLaunch({
      id: offlineChapters.key('c1'),
      kind: 'chapter_delete',
      entityId: 'c1',
      bookId: 'b1',
      queuedAt: 1,
    });
    expect(localStorage.getItem('as-draft:delete:chapter:c1')).not.toBeNull();
    let keptDuringRpc: string | null = 'not-checked';
    rpc.mockImplementation(async () => {
      keptDuringRpc = localStorage.getItem('as-draft:delete:chapter:c1');
      return { data: 'c1', error: null };
    });
    const { client } = watchedClient(keys);
    await restoreDeletedChapter(client, 'b1', 't1', undefined, { chapterId: 'c1' });
    expect(keptDuringRpc).toBeNull();
    expect(localStorage.getItem('as-draft:delete:chapter:c1')).toBeNull();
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

describe('deleteChapterQuestion', () => {
  const tail = ' Её можно вернуть из корзины в течение 30 дней.';

  it('называет главу', () => {
    expect(deleteChapterQuestion('Пристань')).toBe(`Удалить главу «Пристань»?${tail}`);
    expect(deleteChapterQuestion('«Маяк»')).toBe(`Удалить главу «Маяк»?${tail}`);
    expect(deleteChapterQuestion('"Маяк" и "Порт"')).toBe(`Удалить главу «"Маяк" и "Порт"»?${tail}`);
  });

  it('главу без названия называет так же, как список глав', () => {
    expect(deleteChapterQuestion('  ')).toBe(`Удалить главу «Без названия»?${tail}`);
  });

  it('длинное название обрезает по слову, сплошное — по длине', () => {
    expect(deleteChapterQuestion('Глава, в которой Анна впервые спускается в трюм и находит письмо деда')).toBe(
      `Удалить главу «Глава, в которой Анна впервые спускается в трюм и находит…»?${tail}`,
    );
    expect(deleteChapterQuestion('я'.repeat(100))).toBe(`Удалить главу «${'я'.repeat(60)}…»?${tail}`);
    // Без «тёмный,…» и без половинки эмодзи на обрыве.
    expect(deleteChapterQuestion('Глава, в которой Анна впервые спускается прямо в тёмный, сырой-пресырой трюм')).toContain('в тёмный…»');
    expect(deleteChapterQuestion('😀'.repeat(100))).toContain(`«${'😀'.repeat(60)}…»`);
  });
});
