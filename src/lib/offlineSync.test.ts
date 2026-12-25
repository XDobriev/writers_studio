// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

// Сетевой adapter подменяется целиком: проверяем правила replay, а не Supabase.
const hasSession = vi.fn(async () => true);
// Ответ на «видна ли книга».
const bookRow = vi.fn();
vi.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: (await hasSession()) ? { access_token: 't' } : null } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => bookRow() }) }) }),
  },
}));

const net = {
  createNote: vi.fn(),
  updateNote: vi.fn(),
  deleteNote: vi.fn(),
  createTimelineEvent: vi.fn(),
  updateTimelineEvent: vi.fn(),
  createCharacter: vi.fn(),
  updateCharacter: vi.fn(),
  updateLocation: vi.fn(),
  updateConnection: vi.fn(),
  createArticle: vi.fn(),
  updateArticle: vi.fn(),
  deleteArticle: vi.fn(),
};
vi.mock('./locations', () => ({ updateLocation: (...a: unknown[]) => net.updateLocation(...a) }));
vi.mock('./connections', () => ({ updateConnection: (...a: unknown[]) => net.updateConnection(...a) }));
vi.mock('./encyclopedia', () => ({
  createArticle: (...a: unknown[]) => net.createArticle(...a),
  updateArticle: (...a: unknown[]) => net.updateArticle(...a),
  deleteArticle: (...a: unknown[]) => net.deleteArticle(...a),
}));
vi.mock('./notes', () => ({
  createNote: (...a: unknown[]) => net.createNote(...a),
  updateNote: (...a: unknown[]) => net.updateNote(...a),
  deleteNote: (...a: unknown[]) => net.deleteNote(...a),
}));
vi.mock('./timeline', () => ({
  createTimelineEvent: (...a: unknown[]) => net.createTimelineEvent(...a),
  updateTimelineEvent: (...a: unknown[]) => net.updateTimelineEvent(...a),
  deleteTimelineEvent: vi.fn(),
}));
vi.mock('./characters', () => ({
  createCharacter: (...a: unknown[]) => net.createCharacter(...a),
  updateCharacter: (...a: unknown[]) => net.updateCharacter(...a),
  deleteCharacter: vi.fn(),
}));

const chapterNet = { createChapter: vi.fn(), updateChapterMeta: vi.fn(), getChapterState: vi.fn() };
vi.mock('./chapters', async (orig) => ({
  ...(await orig<typeof import('./chapters')>()),
  createChapter: (...a: unknown[]) => chapterNet.createChapter(...a),
  updateChapterMeta: (...a: unknown[]) => chapterNet.updateChapterMeta(...a),
  getChapterState: (...a: unknown[]) => chapterNet.getChapterState(...a),
}));

import { registerActiveAutosaveBook, replayOutboxItem } from './offlineSync';
import {
  clearOfflineStore, ensureOfflineStoreOwner, getCachedChapterContent, keepEditForNextLaunch, listOutboxItems,
  outboxPlainText, upsertOutboxItem,
} from './offlineStore';
import { offlineArticles, offlineChapters, offlineCharacters, offlineNotes, offlineTimeline } from './offlineEntities';
import { listLostTexts } from './chapterDrafts';
import { htmlToText } from './htmlUtils';
import { QUERY_KEYS } from './queries';

const pgError = (code: string) => Object.assign(new Error(code), { code });

function ctx(pendingChapterCreateIds: string[] = []) {
  return { userId: 'u1', pendingChapterCreateIds: new Set(pendingChapterCreateIds), queryClient: new QueryClient() };
}

const notePayload = (chapterId: string | null) => ({
  id: 'n1', kind: 'idea' as const, text: 'Текст', position: 0, custom_label: null, custom_color: null, chapter_id: chapterId,
});

beforeEach(async () => {
  await clearOfflineStore();
  localStorage.clear();
  bookRow.mockReset().mockResolvedValue({ data: { id: 'b1' }, error: null });
  Object.values(net).forEach((fn) => fn.mockReset());
  hasSession.mockReset().mockResolvedValue(true);
});

describe('replayOutboxItem', () => {
  it('отправляет созданную офлайн заметку и убирает её из очереди', async () => {
    await offlineNotes.queueCreate('b1', notePayload(null));
    const [item] = await listOutboxItems('b1');
    net.createNote.mockResolvedValue({});

    await expect(replayOutboxItem(item, ctx())).resolves.toBe('note');
    expect(net.createNote).toHaveBeenCalledWith('b1', 'idea', 'Текст', undefined, undefined, undefined, { id: 'n1', userId: 'u1', position: 0 });
    expect(await listOutboxItems('b1')).toEqual([]);
  });

  it('ждёт создания главы, к которой привязана заметка', async () => {
    await offlineNotes.queueCreate('b1', notePayload('c1'));
    const [item] = await listOutboxItems('b1');

    await expect(replayOutboxItem(item, ctx(['c1']))).resolves.toBeNull();
    expect(net.createNote).not.toHaveBeenCalled();
    expect(await listOutboxItems('b1')).toHaveLength(1);
  });

  it('при удалённой главе (23503) сохраняет заметку без привязки к главе', async () => {
    await offlineNotes.queueCreate('b1', notePayload('c-gone'));
    const [item] = await listOutboxItems('b1');
    net.createNote.mockRejectedValueOnce(pgError('23503')).mockResolvedValueOnce({});

    await expect(replayOutboxItem(item, ctx())).resolves.toBe('note');
    expect(net.createNote).toHaveBeenCalledTimes(2);
    expect(net.createNote.mock.calls[1][5]).toBeUndefined();
    expect(await listOutboxItems('b1')).toEqual([]);
  });

  it('отбрасывает обновление удалённой на сервере записи (PGRST116) при живой сессии', async () => {
    await offlineNotes.queueUpdate('b1', 'n1', { patch: { kind: 'idea', text: 'x', custom_label: null, custom_color: null } });
    const [item] = await listOutboxItems('b1');
    net.updateNote.mockRejectedValue(pgError('PGRST116'));

    await expect(replayOutboxItem(item, ctx())).resolves.toBe('note');
    expect(await listOutboxItems('b1')).toEqual([]);
  });

  it('без сессии оставляет запись в очереди и пробрасывает ошибку', async () => {
    hasSession.mockResolvedValue(false);
    await offlineNotes.queueUpdate('b1', 'n1', { patch: { kind: 'idea', text: 'x', custom_label: null, custom_color: null } });
    const [item] = await listOutboxItems('b1');
    net.updateNote.mockRejectedValue(pgError('PGRST116'));

    await expect(replayOutboxItem(item, ctx())).rejects.toThrow('PGRST116');
    expect(await listOutboxItems('b1')).toHaveLength(1);
  });

  it('обновление события хронологии с исчезнувшей главой повторяется без chapter_id', async () => {
    await offlineTimeline.queueUpdate('b1', 'e1', { patch: { chapter_id: 'c-gone', title: 'T' } });
    const [item] = await listOutboxItems('b1');
    net.updateTimelineEvent.mockRejectedValueOnce(pgError('23503')).mockResolvedValueOnce({});

    await expect(replayOutboxItem(item, ctx())).resolves.toBe('timeline');
    expect(net.updateTimelineEvent).toHaveBeenLastCalledWith('e1', { chapter_id: null, title: 'T' }, undefined);
  });

  it('сетевая ошибка оставляет запись в очереди', async () => {
    await offlineTimeline.queueCreate('b1', {
      id: 'e1', era: '', title: 'T', description: '', type: 'plot', chapter_id: null, position: 0,
    });
    const [item] = await listOutboxItems('b1');
    net.createTimelineEvent.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(replayOutboxItem(item, ctx())).rejects.toThrow('Failed to fetch');
    expect(await listOutboxItems('b1')).toHaveLength(1);
  });

  it('не трогает правки глав книги, открытой в редакторе', async () => {
    await offlineChapters.queueUpdate('b1', 'c1', { patch: { title: 'Новое' }, baseUpdatedAt: null });
    const [item] = await listOutboxItems('b1');
    const release = registerActiveAutosaveBook('b1');
    try {
      await expect(replayOutboxItem(item, ctx())).resolves.toBeNull();
      expect(await listOutboxItems('b1')).toHaveLength(1);
    } finally {
      release();
    }
  });
});

describe('статья энциклопедии в очереди', () => {
  const article = { id: 'a1', title: 'Папка', aliases: [], category: null, body: '', match_lowercase: true };

  it('создание и правки уходят одной записью со всеми полями', async () => {
    await offlineArticles.queueCreate('b1', article);
    await offlineArticles.queueUpdate('b1', 'a1', { patch: { title: 'Синяя папка', aliases: ['дело'], category: 'Улики' } });
    await offlineArticles.queueUpdate('b1', 'a1', { patch: { body: 'Картонная.', match_lowercase: false } });
    const items = await listOutboxItems('b1');
    expect(items).toHaveLength(1);
    net.createArticle.mockResolvedValue({});

    await expect(replayOutboxItem(items[0], ctx())).resolves.toBe('article');
    expect(net.createArticle).toHaveBeenCalledWith('b1', 'u1', {
      id: 'a1', title: 'Синяя папка', aliases: ['дело'], category: 'Улики', body: 'Картонная.', match_lowercase: false,
    });
    expect(await listOutboxItems('b1')).toEqual([]);
  });

  it('созданная и удалённая до отправки не оставляет следа', async () => {
    await offlineArticles.queueCreate('b1', article);
    await offlineArticles.queueDelete('b1', 'a1');
    expect(await listOutboxItems('b1')).toEqual([]);
  });

  it('две правки склеиваются, точка отсчёта остаётся от первой', async () => {
    await offlineArticles.queueUpdate('b1', 'a1', { patch: { body: 'Раз' }, seen: { body: 'Было' } });
    await offlineArticles.queueUpdate('b1', 'a1', { patch: { body: 'Два' }, seen: { body: 'Раз' } });
    const [item] = await listOutboxItems('b1');
    net.updateArticle.mockResolvedValue({});
    await replayOutboxItem(item, ctx());
    expect(net.updateArticle).toHaveBeenCalledWith('a1', { body: 'Два' }, { body: 'Было' });
  });

  it('удаление доходит до сервера', async () => {
    await offlineArticles.queueDelete('b1', 'a1');
    const [item] = await listOutboxItems('b1');
    await expect(replayOutboxItem(item, ctx())).resolves.toBe('article');
    expect(net.deleteArticle).toHaveBeenCalledWith('a1');
  });

  it('набранное можно забрать текстом: описание и категория на месте', async () => {
    await offlineArticles.queueCreate('b1', { ...article, category: 'Улики', body: 'Картонная.' });
    expect(outboxPlainText(await listOutboxItems('b1'))).toBe('Папка\n\nУлики\n\nКартонная.');
  });
});

describe('книга стала недоступна', () => {
  const noBook = () => bookRow.mockResolvedValue({ data: null, error: null });
  const queueNote = async (text = 'Текст') => {
    await offlineNotes.queueCreate('b1', { ...notePayload(null), text });
    return (await listOutboxItems('b1'))[0];
  };

  it.each(['42501', '23503'])('создание заметки (%s): текст отложен, очередь пуста', async (code) => {
    noBook();
    net.createNote.mockRejectedValue(pgError(code));
    await expect(replayOutboxItem(await queueNote(), ctx())).resolves.toBe('note');
    expect(await listOutboxItems('b1')).toEqual([]);
    expect(listLostTexts()).toEqual([expect.objectContaining({ id: 'n1', bookId: 'b1', kind: 'note' })]);
  });

  it('правка персонажа (PGRST116): длинный текст отложен', async () => {
    noBook();
    await offlineCharacters.queueUpdate('b1', 'h1', { patch: { backstory: 'Детство' } });
    net.updateCharacter.mockRejectedValue(pgError('PGRST116'));
    await replayOutboxItem((await listOutboxItems('b1'))[0], ctx());
    expect(listLostTexts()[0]).toMatchObject({ id: 'h1', kind: 'character' });
    expect(listLostTexts()[0].content).toContain('Детство');
  });

  it.each([
    [
      'персонажа',
      () => offlineCharacters.queueUpdate('b1', 'h1', { patch: { backstory: 'Детство' } }),
      net.updateCharacter,
      QUERY_KEYS.characters('b1'),
      { pages: [[{ id: 'h1', name: 'Анна' }]], pageParams: [0] },
      'Анна',
    ],
    [
      'события',
      () => offlineTimeline.queueUpdate('b1', 'e1', { patch: { description: 'Бой' } }),
      net.updateTimelineEvent,
      QUERY_KEYS.timelineEvents('b1'),
      [{ id: 'e1', title: 'Битва' }],
      'Битва',
    ],
    [
      'статьи',
      () => offlineArticles.queueUpdate('b1', 'a1', { patch: { body: 'Картонная' } }),
      net.updateArticle,
      QUERY_KEYS.articles('b1'),
      [{ id: 'a1', title: 'Папка' }],
      'Папка',
    ],
  ])('имя %s берётся из кэша, если правили только описание', async (_what, queue, send, key, cached, name) => {
    noBook();
    await queue();
    send.mockRejectedValue(pgError('PGRST116'));
    const context = ctx();
    context.queryClient.setQueryData(key, cached);
    await replayOutboxItem((await listOutboxItems('b1'))[0], context);
    expect(listLostTexts()[0].title).toBe(name);
  });

  it('событие без описания: убирается из очереди, откладывать нечего', async () => {
    noBook();
    await offlineTimeline.queueCreate('b1', {
      id: 'e1', era: '', title: 'T', description: '', type: 'plot', chapter_id: null, position: 0,
    });
    net.createTimelineEvent.mockRejectedValue(pgError('42501'));
    await replayOutboxItem((await listOutboxItems('b1'))[0], ctx());
    expect(await listOutboxItems('b1')).toEqual([]);
    expect(listLostTexts()).toEqual([]);
  });

  it('книга видна — ошибка остаётся ошибкой', async () => {
    net.createNote.mockRejectedValue(pgError('42501'));
    await expect(replayOutboxItem(await queueNote(), ctx())).rejects.toThrow('42501');
    expect(await listOutboxItems('b1')).toHaveLength(1);
    expect(listLostTexts()).toEqual([]);
  });

  it('хранилище переполнено — запись остаётся в очереди', async () => {
    noBook();
    net.createNote.mockRejectedValue(pgError('42501'));
    const item = await queueNote();
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    try {
      await expect(replayOutboxItem(item, ctx())).rejects.toThrow('quota');
    } finally {
      setItem.mockRestore();
    }
    expect(await listOutboxItems('b1')).toHaveLength(1);
  });

  it('свободная сцена при переполненном хранилище тоже остаётся в очереди', async () => {
    noBook();
    await upsertOutboxItem({
      id: 'draft:d1', kind: 'draft_create', entityId: 'd1', bookId: 'b1', queuedAt: 1,
      payload: { id: 'd1', title: 'Сцена', content: '<p>Текст сцены</p>', words: 2, position: 0 },
    } as never);
    const [item] = await listOutboxItems('b1');
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    try {
      await expect(replayOutboxItem(item, ctx())).rejects.toThrow('quota');
    } finally {
      setItem.mockRestore();
    }
    expect(await listOutboxItems('b1')).toHaveLength(1);
  });

  it('проверка книги не дошла по сети — запись остаётся в очереди', async () => {
    bookRow.mockResolvedValue({ data: null, error: new TypeError('Failed to fetch') });
    net.createNote.mockRejectedValue(pgError('23503'));
    await expect(replayOutboxItem(await queueNote(), ctx())).rejects.toThrow('Failed to fetch');
    expect(await listOutboxItems('b1')).toHaveLength(1);
  });

  it('знаки < и переносы строк копируются дословно', async () => {
    noBook();
    net.createNote.mockRejectedValue(pgError('42501'));
    await replayOutboxItem(await queueNote('a < b\nвторая'), ctx());
    // У заметки поле одно: подпись «Текст» в копию не идёт.
    expect(htmlToText(listLostTexts()[0].content)).toBe('a < b\nвторая');
  });
});

describe('правка, отложенная при уходе со страницы (L-35)', () => {
  const kept = (kind: string, entityId: string, patch: object, seen?: object) => keepEditForNextLaunch({
    id: `${kind.replace('_update', '')}:${entityId}`, kind, entityId, bookId: 'b1', patch, seen, queuedAt: 1,
  } as never);

  it.each([
    ['character_update', net.updateCharacter, { appearance: 'рыжая' }, { appearance: '' }, 'character'],
    ['location_update', net.updateLocation, { description: 'в тумане' }, { description: '' }, 'location'],
    ['article_update', net.updateArticle, { body: 'картонная' }, { body: '' }, 'article'],
  ])('%s после запуска уходит с точкой отсчёта', async (kind, request, patch, seen, entity) => {
    kept(kind, 'x1', patch, seen);
    await ensureOfflineStoreOwner('u1');
    const [item] = await listOutboxItems('b1');

    await expect(replayOutboxItem(item, ctx())).resolves.toBe(entity);
    expect(request).toHaveBeenCalledWith('x1', patch, seen);
    expect(await listOutboxItems('b1')).toEqual([]);
  });

  it('подпись и вид связи мест уходят одной записью', async () => {
    kept('connection_update', 'k1', { label: 'тракт' });
    await ensureOfflineStoreOwner('u1');
    await upsertOutboxItem({
      id: 'connection:k1', kind: 'connection_update', entityId: 'k1', bookId: 'b1', patch: { style: 'river' }, queuedAt: 2,
    });
    const [item] = await listOutboxItems('b1');

    await expect(replayOutboxItem(item, ctx())).resolves.toBe('connection');
    expect(net.updateConnection).toHaveBeenCalledWith('k1', { label: 'тракт', style: 'river' });
  });
});

describe('отправка, ответившая после выхода из аккаунта', () => {
  const server = { id: 'c1', book_id: 'b1', content: '<p>Текст</p>', updated_at: 'v2' };
  it.each([
    ['chapter_create', chapterNet.createChapter, { payload: { id: 'c1', title: 'Глава', content: '<p>Текст</p>' } }],
    ['chapter_update', chapterNet.updateChapterMeta, { patch: { content: '<p>Текст</p>' }, baseUpdatedAt: 'v1' }],
  ])('%s не кладёт текст главы на устройство', async (kind, request, body) => {
    await upsertOutboxItem({
      id: offlineChapters.key('c1'), kind, entityId: 'c1', bookId: 'b1', queuedAt: 1, ...body,
    } as never);
    const [item] = await listOutboxItems('b1');
    let resolve!: () => void;
    request.mockImplementationOnce(() => new Promise((ok) => { resolve = () => ok(server); }));

    const sending = replayOutboxItem(item, ctx());
    await vi.waitFor(() => expect(request).toHaveBeenCalled());
    await clearOfflineStore();
    resolve();
    await sending;

    expect(await getCachedChapterContent('c1')).toBeNull();
  });
});

describe('повторная запись после конфликта, ответившая после выхода', () => {
  it('не кладёт текст главы на устройство', async () => {
    await upsertOutboxItem({
      id: offlineChapters.key('c1'), kind: 'chapter_update', entityId: 'c1', bookId: 'b1', queuedAt: 1,
      patch: { content: '<p>Моё</p>' }, baseUpdatedAt: 'v1', baseContent: '<p>Было</p>',
    } as never);
    const [item] = await listOutboxItems('b1');
    let resolve!: () => void;
    chapterNet.updateChapterMeta.mockReset()
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(() => new Promise((ok) => { resolve = () => ok({ id: 'c1', updated_at: 'v3' }); }));
    chapterNet.getChapterState.mockResolvedValueOnce({ content: '<p>Было</p>', updated_at: 'v2' });

    const sending = replayOutboxItem(item, ctx());
    await vi.waitFor(() => expect(chapterNet.updateChapterMeta).toHaveBeenCalledTimes(2));
    await clearOfflineStore();
    resolve();
    await sending;

    expect(await getCachedChapterContent('c1')).toBeNull();
  });
});
