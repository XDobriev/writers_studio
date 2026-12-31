// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { findHits, findPlainHits, htmlToDoc } from './bookSearch';
import type { SearchSource } from './bookSearchSources';
import { registerBookAutosaveBridge, registerOpenEditorReplace } from './bookSearchStore';
import { clearOfflineStore, getCachedChapterContent, listOutboxItems, removeOutboxItem, upsertOutboxItem } from './offlineStore';
import { QUERY_KEYS } from './queries';
import type { ChapterMeta } from './chapters';
import type { DraftScene } from './draftScenes';
import type { TimelineEvent } from './timeline';

const sendChapterPatch = vi.fn();
const sendDraftPatch = vi.fn();
const updateTimelineEvent = vi.fn();
const createVersion = vi.fn();
const listMatchableCharacters = vi.fn();
const syncBacklinks = vi.fn();

vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
}));
vi.mock('./chapterSync', () => ({
  sendChapterPatch: (...args: unknown[]) => sendChapterPatch(...args),
  sendDraftPatch: (...args: unknown[]) => sendDraftPatch(...args),
  sendKeepalivePatches: vi.fn(),
  isGoneOnServer: vi.fn(async () => false),
}));
vi.mock('./timeline', async (orig) => ({
  ...(await orig<typeof import('./timeline')>()),
  updateTimelineEvent: (...args: unknown[]) => updateTimelineEvent(...args),
}));
vi.mock('./versions', () => ({
  createVersion: (...args: unknown[]) => createVersion(...args),
}));
vi.mock('./crossrefs', () => ({
  listMatchableCharacters: (...args: unknown[]) => listMatchableCharacters(...args),
  syncBacklinks: (...args: unknown[]) => syncBacklinks(...args),
}));

import { replaceBookMatches } from './bookReplace';
import { useChapterAutosave, type ChapterAutosave } from './useChapterAutosave';

const T1 = '2026-12-01T10:00:00.000Z';
const T2 = '2026-12-02T10:00:00.000Z';
const UNKNOWN_BASE = '1970-01-01T00:00:00Z';

let client: QueryClient;
let online = true;

beforeEach(async () => {
  online = true;
  localStorage.clear();
  await clearOfflineStore();
  client = new QueryClient();
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  sendChapterPatch.mockReset();
  sendDraftPatch.mockReset();
  updateTimelineEvent.mockReset();
  createVersion.mockReset().mockResolvedValue(undefined);
  listMatchableCharacters.mockReset().mockResolvedValue([{ id: 'char-1', name: 'Рута', aliases: [] }]);
  syncBacklinks.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  client.clear();
});

describe('replaceBookMatches (F-16)', () => {
  it('обновляет главу, сцену и событие хронологии, создаёт снимок версии и синхронизирует бэклинки', async () => {
    const chHtml = '<p>Иней ждала у башни.</p>';
    const chDoc = htmlToDoc(chHtml);
    const chSource: SearchSource = { kind: 'chapter', id: 'c1', title: 'Глава 1', html: chHtml, updatedAt: T1 };

    const draftHtml = '<p>Иней открыла дверь.</p>';
    const draftDoc = htmlToDoc(draftHtml);
    const draftSource: SearchSource = { kind: 'draft', id: 'd1', title: 'Набросок', html: draftHtml, updatedAt: T1 };

    const ev: TimelineEvent = {
      id: 'e1', book_id: 'b1', user_id: 'u1', era: 'Весна', title: 'План Иней',
      description: 'Союз Стена и Иней', type: 'character', chapter_id: 'c1', character_ids: [], location_id: null, position: 0,
      created_at: T1, updated_at: T1,
    };
    const evSource: SearchSource = { kind: 'timeline', id: 'e1', title: ev.title, html: '', timelineEvent: ev };

    client.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters('b1'), [{
      id: 'c1', book_id: 'b1', user_id: 'u1', title: 'Глава 1', position: 0,
      words: 4, status: 'draft', synopsis: '', created_at: T1, updated_at: T1,
    }]);
    client.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes('b1'), [{
      id: 'd1', book_id: 'b1', user_id: 'u1', title: 'Набросок', content: draftHtml,
      words: 3, position: 0, created_at: T1, updated_at: T1,
    }]);
    client.setQueryData<TimelineEvent[]>(QUERY_KEYS.timelineEvents('b1'), [ev]);

    sendChapterPatch.mockResolvedValue({
      status: 'saved',
      meta: { id: 'c1', words: 4, updated_at: T2 },
      conflict: false,
    });
    sendDraftPatch.mockResolvedValue({
      status: 'saved',
      scene: { id: 'd1', book_id: 'b1', user_id: 'u1', title: 'Набросок', content: '<p>Рута открыла дверь.</p>', words: 3, position: 0, created_at: T1, updated_at: T2 },
      copy: null,
    });
    updateTimelineEvent.mockResolvedValue({ ...ev, title: 'План Рута', description: 'Союз Стена и Рута', updated_at: T2 });

    const res = await replaceBookMatches({
      bookId: 'b1',
      userId: 'u1',
      queryClient: client,
      replacement: 'Рута',
      targets: [
        { source: chSource, doc: chDoc, hits: findHits(chDoc, 'Иней') },
        { source: draftSource, doc: draftDoc, hits: findHits(draftDoc, 'Иней') },
        {
          source: evSource,
          hits: [
            ...findPlainHits(ev.title, 'Иней', 'title'),
            ...findPlainHits(ev.description ?? '', 'Иней', 'description'),
          ],
        },
      ],
    });

    expect(res).toEqual({
      replacedHits: 4,
      chaptersUpdated: 1,
      draftsUpdated: 1,
      timelineUpdated: 1,
      conflicts: 0,
      draftConflicts: 0,
      rescued: 0,
      queuedOffline: 0,
      queuedOnline: 0,
      failedTitles: [],
    });
    expect(createVersion).toHaveBeenCalledWith('c1', 'u1', chHtml, 4, 'manual');
    expect(sendChapterPatch).toHaveBeenCalledWith(expect.objectContaining({
      id: 'c1',
      patch: { content: '<p>Рута ждала у башни.</p>', words: 4 },
      baseUpdatedAt: T1,
      knownServerContent: chHtml,
    }));
    expect(await getCachedChapterContent('c1')).toMatchObject({ content: '<p>Рута ждала у башни.</p>', updatedAt: T2 });
    expect(syncBacklinks).toHaveBeenCalledWith('c1', 'b1', '<p>Рута ждала у башни.</p>', expect.any(Array));
    expect(updateTimelineEvent).toHaveBeenCalledWith(
      'e1',
      { title: 'План Рута', description: 'Союз Стена и Рута' },
      { description: 'Союз Стена и Иней' },
    );
    expect(client.getQueryData<TimelineEvent[]>(QUERY_KEYS.timelineEvents('b1'))?.[0]).toMatchObject({
      title: 'План Рута',
      description: 'Союз Стена и Рута',
    });
  });

  it('при unknown updatedAt использует UNKNOWN_BASE, а не null, и передаёт knownServerContent', async () => {
    const chHtml = '<p>Иней в черновике.</p>';
    const chDoc = htmlToDoc(chHtml);
    sendChapterPatch.mockResolvedValue({
      status: 'saved',
      meta: { id: 'c1', words: 3, updated_at: T2 },
      conflict: false,
    });

    await replaceBookMatches({
      bookId: 'b1',
      userId: 'u1',
      queryClient: client,
      replacement: 'Рута',
      targets: [{
        source: {
          kind: 'chapter',
          id: 'c1',
          title: 'Глава 1',
          html: chHtml,
          updatedAt: null,
          knownServerContent: '<p>На сервере</p>',
        },
        doc: chDoc,
        hits: findHits(chDoc, 'Иней'),
      }],
    });

    expect(sendChapterPatch).toHaveBeenCalledWith(expect.objectContaining({
      baseUpdatedAt: UNKNOWN_BASE,
      knownServerContent: '<p>На сервере</p>',
      sentContent: chHtml,
    }));
  });

  it('открытую главу отдаёт живому редактору и не шлёт sendChapterPatch напрямую', async () => {
    const chHtml = '<p>Иней в комнате.</p>';
    const chDoc = htmlToDoc(chHtml);
    const chSource: SearchSource = { kind: 'chapter', id: 'c1', title: 'Глава 1', html: chHtml, updatedAt: T1 };
    const applied = vi.fn(() => 'applied' as const);
    const unregister = registerOpenEditorReplace(applied);
    try {
      const res = await replaceBookMatches({
        bookId: 'b1',
        userId: 'u1',
        queryClient: client,
        replacement: 'Рута',
        targets: [{ source: chSource, doc: chDoc, hits: findHits(chDoc, 'Иней') }],
      });
      expect(applied).toHaveBeenCalledWith('chapter', 'c1', '<p>Рута в комнате.</p>', chHtml);
      expect(sendChapterPatch).not.toHaveBeenCalled();
      expect(res.chaptersUpdated).toBe(1);
      expect(res.replacedHits).toBe(1);
    } finally {
      unregister();
    }
  });

  it('не заменяет главу, прежний текст которой не удалось сохранить в «Версиях»', async () => {
    const chHtml = '<p>Иней в комнате.</p>';
    const chDoc = htmlToDoc(chHtml);
    const chSource: SearchSource = { kind: 'chapter', id: 'c1', title: 'Глава 1', html: chHtml, updatedAt: T1 };
    createVersion.mockRejectedValue({ code: '42501', message: 'permission denied' });
    const res = await replaceBookMatches({
      bookId: 'b1',
      userId: 'u1',
      queryClient: client,
      replacement: 'Рута',
      targets: [{ source: chSource, doc: chDoc, hits: findHits(chDoc, 'Иней') }],
    });
    expect(sendChapterPatch).not.toHaveBeenCalled();
    expect(res).toMatchObject({ chaptersUpdated: 0, failedTitles: ['Глава 1'] });
  });

  it('оборванная сеть при записи снимка: глава не меняется и в очередь не встаёт', async () => {
    const chHtml = '<p>Иней в комнате.</p>';
    const chDoc = htmlToDoc(chHtml);
    const chSource: SearchSource = { kind: 'chapter', id: 'c1', title: 'Глава 1', html: chHtml, updatedAt: T1 };
    // Так supabase-js отдаёт оборванный fetch; navigator.onLine при этом true.
    createVersion.mockRejectedValue({ code: '', message: 'TypeError: Failed to fetch' });
    const res = await replaceBookMatches({
      bookId: 'b1',
      userId: 'u1',
      queryClient: client,
      replacement: 'Рута',
      targets: [{ source: chSource, doc: chDoc, hits: findHits(chDoc, 'Иней') }],
    });
    expect(sendChapterPatch).not.toHaveBeenCalled();
    expect(await listOutboxItems('b1')).toEqual([]);
    expect(res).toMatchObject({ chaptersUpdated: 0, replacedHits: 0, queuedOnline: 0, failedTitles: ['Глава 1'] });
  });

  it.each([
    { snapshot: 'записан', saved: true, content: '<p>Рута в комнате.</p>', result: { chaptersUpdated: 1, queuedOnline: 1, failedTitles: [] } },
    { snapshot: 'не записан', saved: false, content: '<p>Иней в комнате.</p>', result: { chaptersUpdated: 0, queuedOnline: 0, failedTitles: ['Глава 1'] } },
  ])('глава из очереди при сети: заменяется только после снимка (снимок $snapshot)', async ({ saved, content, result }) => {
    const chHtml = '<p>Иней в комнате.</p>';
    const chDoc = htmlToDoc(chHtml);
    const chSource: SearchSource = { kind: 'chapter', id: 'c1', title: 'Глава 1', html: chHtml, updatedAt: T1 };
    await upsertOutboxItem({
      id: 'chapter:c1', kind: 'chapter_update', entityId: 'c1', bookId: 'b1',
      patch: { content: chHtml, words: 3 }, baseUpdatedAt: T1, baseContent: null, queuedAt: 1,
    });
    if (!saved) createVersion.mockRejectedValue({ code: '', message: 'TypeError: Failed to fetch' });
    const res = await replaceBookMatches({
      bookId: 'b1',
      userId: 'u1',
      queryClient: client,
      replacement: 'Рута',
      targets: [{ source: chSource, doc: chDoc, hits: findHits(chDoc, 'Иней') }],
    });
    expect(createVersion).toHaveBeenCalledWith('c1', 'u1', chHtml, 3, 'manual');
    expect(await listOutboxItems('b1')).toMatchObject([{ patch: { content } }]);
    expect(res).toMatchObject(result);
  });

  it('глава, ещё не созданная на сервере: замена ложится в очередь создания без снимка', async () => {
    const chHtml = '<p>Иней в комнате.</p>';
    const chDoc = htmlToDoc(chHtml);
    const chSource: SearchSource = {
      kind: 'chapter', id: 'c1', title: 'Глава 1', html: chHtml, updatedAt: null, knownServerContent: null,
    };
    await upsertOutboxItem({
      id: 'chapter:c1', kind: 'chapter_create', entityId: 'c1', bookId: 'b1',
      payload: { id: 'c1', title: 'Глава 1', content: chHtml, synopsis: '', words: 3, status: 'draft', position: 1 }, queuedAt: 1,
    });
    // Снимок к главе, которой нет на сервере, отклонили бы права доступа.
    createVersion.mockRejectedValue({ code: '42501', message: 'new row violates row-level security policy' });
    const res = await replaceBookMatches({
      bookId: 'b1',
      userId: 'u1',
      queryClient: client,
      replacement: 'Рута',
      targets: [{ source: chSource, doc: chDoc, hits: findHits(chDoc, 'Иней') }],
    });
    expect(createVersion).not.toHaveBeenCalled();
    expect(await listOutboxItems('b1')).toMatchObject([{ kind: 'chapter_create', payload: { content: '<p>Рута в комнате.</p>' } }]);
    expect(res).toMatchObject({ chaptersUpdated: 1, queuedOnline: 1, failedTitles: [] });
  });

  it('правка из очереди ушла, пока писался снимок: замена идёт прямой отправкой и знает свой прежний текст', async () => {
    const serverHtml = '<p>Старое.</p>';
    const chHtml = '<p>Иней в комнате.</p>';
    const chDoc = htmlToDoc(chHtml);
    const chSource: SearchSource = {
      kind: 'chapter', id: 'c1', title: 'Глава 1', html: chHtml, updatedAt: T1, knownServerContent: serverHtml,
    };
    await upsertOutboxItem({
      id: 'chapter:c1', kind: 'chapter_update', entityId: 'c1', bookId: 'b1',
      patch: { content: chHtml, words: 3 }, baseUpdatedAt: T1, baseContent: serverHtml, queuedAt: 1,
    });
    createVersion.mockImplementation(() => removeOutboxItem('chapter:c1'));
    sendChapterPatch.mockResolvedValue({ status: 'saved', meta: { id: 'c1', updated_at: T2, words: 3 }, conflict: false });
    const res = await replaceBookMatches({
      bookId: 'b1',
      userId: 'u1',
      queryClient: client,
      replacement: 'Рута',
      targets: [{ source: chSource, doc: chDoc, hits: findHits(chDoc, 'Иней') }],
    });
    // Поставленная в очередь со старой базой, замена приняла бы только что отправленный текст за чужой.
    expect(await listOutboxItems('b1')).toEqual([]);
    expect(sendChapterPatch).toHaveBeenCalledWith(expect.objectContaining({
      baseUpdatedAt: T1, knownServerContent: serverHtml, sentContent: chHtml,
    }));
    expect(res).toMatchObject({ chaptersUpdated: 1, queuedOnline: 0 });
  });

  it('открытую главу с изменившимся текстом не трогает ни в редакторе, ни на сервере', async () => {
    const chHtml = '<p>Иней в комнате.</p>';
    const chDoc = htmlToDoc(chHtml);
    const chSource: SearchSource = { kind: 'chapter', id: 'c1', title: 'Глава 1', html: chHtml, updatedAt: T1 };
    const unregister = registerOpenEditorReplace(() => 'stale');
    try {
      const res = await replaceBookMatches({
        bookId: 'b1',
        userId: 'u1',
        queryClient: client,
        replacement: 'Рута',
        targets: [{ source: chSource, doc: chDoc, hits: findHits(chDoc, 'Иней') }],
      });
      expect(sendChapterPatch).not.toHaveBeenCalled();
      expect(createVersion).not.toHaveBeenCalled();
      expect(res).toMatchObject({ chaptersUpdated: 0, replacedHits: 0, failedTitles: ['Глава 1'] });
    } finally {
      unregister();
    }
  });

  it('без сети складывает замены глав, сцен и хронологии в outbox с UNKNOWN_BASE при null updatedAt', async () => {
    online = false;
    const chHtml = '<p>Иней здесь.</p>';
    const chDoc = htmlToDoc(chHtml);
    const ev: TimelineEvent = {
      id: 'e1', book_id: 'b1', user_id: 'u1', era: '', title: 'Иней',
      description: '', type: 'plot', chapter_id: null, character_ids: [], location_id: null, position: 0, created_at: T1, updated_at: T1,
    };

    const res = await replaceBookMatches({
      bookId: 'b1',
      userId: 'u1',
      queryClient: client,
      replacement: 'Рута',
      targets: [
        { source: { kind: 'chapter', id: 'c1', title: 'Глава 1', html: chHtml, updatedAt: null }, doc: chDoc, hits: findHits(chDoc, 'Иней') },
        { source: { kind: 'timeline', id: 'e1', title: ev.title, html: '', timelineEvent: ev }, hits: findPlainHits(ev.title, 'Иней', 'title') },
      ],
    });

    expect(res.queuedOffline).toBe(2);
    expect(res.queuedOnline).toBe(0);
    expect(sendChapterPatch).not.toHaveBeenCalled();
    expect(updateTimelineEvent).not.toHaveBeenCalled();
    const outbox = await listOutboxItems('b1');
    expect(outbox.map((i) => i.kind).sort()).toEqual(['chapter_update', 'timeline_update']);
    const chItem = outbox.find((i) => i.kind === 'chapter_update');
    expect(chItem?.kind === 'chapter_update' && chItem.baseUpdatedAt).toBe(UNKNOWN_BASE);
  });

  it('без сети: набранное в другой вкладке после открытия окна уходит в копию, а не стирается', async () => {
    online = false;
    const seen = '<p>Иней здесь.</p>';
    const typed = '<p>Иней здесь. И дописано в другой вкладке.</p>';
    const doc = htmlToDoc(seen);
    await upsertOutboxItem({
      id: 'chapter:c1', kind: 'chapter_update', entityId: 'c1', bookId: 'b1',
      patch: { content: typed }, baseUpdatedAt: T1, baseContent: seen, queuedAt: 1,
    }, { writer: 'tab-a' });
    await upsertOutboxItem({
      id: 'draft:d1', kind: 'draft_update', entityId: 'd1', bookId: 'b1',
      patch: { content: typed }, baseUpdatedAt: T1, baseContent: seen, queuedAt: 1,
    }, { writer: 'tab-a' });

    const res = await replaceBookMatches({
      bookId: 'b1', userId: 'u1', queryClient: client, replacement: 'Рута',
      targets: [
        { source: { kind: 'chapter', id: 'c1', title: 'Глава 1', html: seen, updatedAt: T1 }, doc, hits: findHits(doc, 'Иней') },
        { source: { kind: 'draft', id: 'd1', title: 'Набросок', html: seen, updatedAt: T1 }, doc, hits: findHits(doc, 'Иней') },
      ],
    });

    const outbox = await listOutboxItems('b1');
    expect(outbox.find((i) => i.kind === 'chapter_copy')).toMatchObject({ entityId: 'c1', payload: { content: typed } });
    expect(outbox.find((i) => i.kind === 'draft_copy')).toMatchObject({ entityId: 'd1', payload: { content: typed, title: 'Набросок' } });
    expect(outbox.find((i) => i.kind === 'chapter_update')).toMatchObject({ patch: { content: '<p>Рута здесь.</p>' } });
    expect(res).toMatchObject({ conflicts: 1, draftConflicts: 1, queuedOffline: 2 });
  });

  it('без сети: свой неотправленный текст, который окно прочитало, копией не становится', async () => {
    online = false;
    const html = '<p>Иней здесь.</p>';
    const doc = htmlToDoc(html);
    await upsertOutboxItem({
      id: 'chapter:c1', kind: 'chapter_update', entityId: 'c1', bookId: 'b1',
      patch: { content: html }, baseUpdatedAt: T1, baseContent: '<p>Было.</p>', queuedAt: 1,
    }, { writer: 'editor' });
    const res = await replaceBookMatches({
      bookId: 'b1', userId: 'u1', queryClient: client, replacement: 'Рута',
      targets: [{ source: { kind: 'chapter', id: 'c1', title: 'Глава 1', html, updatedAt: T1 }, doc, hits: findHits(doc, 'Иней') }],
    });
    expect((await listOutboxItems('b1')).map((i) => i.kind)).toEqual(['chapter_update']);
    expect(res.conflicts).toBe(0);
  });

  it('при ошибке сервера на одной главе продолжает остальные и называет несохранённую', async () => {
    const d1 = htmlToDoc('<p>Иней 1.</p>');
    const d2 = htmlToDoc('<p>Иней 2.</p>');
    sendChapterPatch
      .mockRejectedValueOnce(new Error('RLS error'))
      .mockResolvedValueOnce({ status: 'saved', meta: { id: 'c2', words: 2, updated_at: T2 }, conflict: false });

    const res = await replaceBookMatches({
      bookId: 'b1',
      userId: 'u1',
      queryClient: client,
      replacement: 'Рута',
      targets: [
        { source: { kind: 'chapter', id: 'c1', title: 'Глава 1', html: '<p>Иней 1.</p>', updatedAt: T1 }, doc: d1, hits: findHits(d1, 'Иней') },
        { source: { kind: 'chapter', id: 'c2', title: 'Глава 2', html: '<p>Иней 2.</p>', updatedAt: T1 }, doc: d2, hits: findHits(d2, 'Иней') },
      ],
    });

    expect(res.chaptersUpdated).toBe(1);
    expect(res.failedTitles).toEqual(['Глава 1']);
  });

  it('конфликт свободной сцены и спасение пропавших глав/сцен добавляются в кэш draftScenes', async () => {
    const draftHtml = '<p>Иней здесь.</p>';
    const draftDoc = htmlToDoc(draftHtml);
    const chHtml = '<p>Иней в удалённой главе.</p>';
    const chDoc = htmlToDoc(chHtml);
    const goneDraftHtml = '<p>Иней в удалённой сцене.</p>';
    const goneDraftDoc = htmlToDoc(goneDraftHtml);

    const existingDraft: DraftScene = {
      id: 'd1', book_id: 'b1', user_id: 'u1', title: 'Набросок', content: draftHtml,
      words: 2, position: 0, created_at: T1, updated_at: T1,
    };
    const copyScene: DraftScene = {
      id: 'd-copy', book_id: 'b1', user_id: 'u1', title: 'Набросок (копия)', content: '<p>Чужой</p>',
      words: 1, position: 1, created_at: T2, updated_at: T2,
    };
    const rescuedChapterScene: DraftScene = {
      id: 'd-rescued-ch', book_id: 'b1', user_id: 'u1', title: 'Глава 1 (спасённая)', content: '<p>Рута в удалённой главе.</p>',
      words: 4, position: 2, created_at: T2, updated_at: T2,
    };
    const rescuedDraftScene: DraftScene = {
      id: 'd-rescued-draft', book_id: 'b1', user_id: 'u1', title: 'Сцена 2 (спасённая)', content: '<p>Рута в удалённой сцене.</p>',
      words: 4, position: 3, created_at: T2, updated_at: T2,
    };
    client.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes('b1'), [existingDraft]);

    sendChapterPatch.mockResolvedValue({ status: 'gone', bookUnavailable: false, rescued: rescuedChapterScene });
    sendDraftPatch
      .mockResolvedValueOnce({
        status: 'saved',
        scene: { ...existingDraft, content: '<p>Рута здесь.</p>', updated_at: T2 },
        copy: copyScene,
      })
      .mockResolvedValueOnce({ status: 'gone', rescued: rescuedDraftScene });

    const res = await replaceBookMatches({
      bookId: 'b1',
      userId: 'u1',
      queryClient: client,
      replacement: 'Рута',
      targets: [
        { source: { kind: 'chapter', id: 'c1', title: 'Глава 1', html: chHtml, updatedAt: T1 }, doc: chDoc, hits: findHits(chDoc, 'Иней') },
        { source: { kind: 'draft', id: 'd1', title: 'Набросок', html: draftHtml, updatedAt: T1 }, doc: draftDoc, hits: findHits(draftDoc, 'Иней') },
        { source: { kind: 'draft', id: 'd2', title: 'Сцена 2', html: goneDraftHtml, updatedAt: T1 }, doc: goneDraftDoc, hits: findHits(goneDraftDoc, 'Иней') },
      ],
    });

    expect(res.conflicts).toBe(0);
    expect(res.draftConflicts).toBe(1);
    expect(res.rescued).toBe(2);
    expect(res.failedTitles).toEqual([]);
    const cachedScenes = client.getQueryData<DraftScene[]>(QUERY_KEYS.draftScenes('b1')) ?? [];
    expect(cachedScenes.map((s) => s.id)).toEqual(['d1', 'd-rescued-ch', 'd-copy', 'd-rescued-draft']);
  });

  it('не считает в replacedHits уже совпадающие без изменений совпадения и пропускает пустую замену', async () => {
    const chHtml = '<p>Рута и рута встретились.</p>';
    const chDoc = htmlToDoc(chHtml);
    const noopHtml = '<p>Рута спит.</p>';
    const noopDoc = htmlToDoc(noopHtml);
    const ev: TimelineEvent = {
      id: 'e1', book_id: 'b1', user_id: 'u1', era: '', title: 'Рута',
      description: 'рута ушла', type: 'plot', chapter_id: null, character_ids: [], location_id: null, position: 0, created_at: T1, updated_at: T1,
    };

    sendChapterPatch.mockResolvedValue({ status: 'saved', meta: { id: 'c1', words: 4, updated_at: T2 }, conflict: false });
    updateTimelineEvent.mockResolvedValue({ ...ev, description: 'Рута ушла', updated_at: T2 });

    const res = await replaceBookMatches({
      bookId: 'b1',
      userId: 'u1',
      queryClient: client,
      replacement: 'Рута',
      targets: [
        { source: { kind: 'chapter', id: 'c1', title: 'Г1', html: chHtml, updatedAt: T1 }, doc: chDoc, hits: findHits(chDoc, 'рута') },
        { source: { kind: 'chapter', id: 'c2', title: 'Г2', html: noopHtml, updatedAt: T1 }, doc: noopDoc, hits: findHits(noopDoc, 'рута') },
        {
          source: { kind: 'timeline', id: 'e1', title: ev.title, html: '', timelineEvent: ev },
          hits: [
            ...findPlainHits(ev.title, 'рута', 'title'),
            ...findPlainHits(ev.description ?? '', 'рута', 'description'),
          ],
        },
      ],
    });

    expect(res.replacedHits).toBe(2);
    expect(res.chaptersUpdated).toBe(1);
    expect(res.timelineUpdated).toBe(1);
    expect(sendChapterPatch).toHaveBeenCalledTimes(1);
    expect(updateTimelineEvent).toHaveBeenCalledWith('e1', { description: 'Рута ушла' }, { description: 'рута ушла' });
  });

  it('координация с BookAutosaveBridge: сбрасывает очередь, сообщает syncSaved и syncQueued (queuedOnline при онлайне)', async () => {
    const flush = vi.fn(async () => {});
    const syncSaved = vi.fn();
    const syncQueued = vi.fn();
    const unregister = registerBookAutosaveBridge('b1', { flush, syncSaved, syncQueued });
    try {
      const d1 = htmlToDoc('<p>Иней 1.</p>');
      const d2 = htmlToDoc('<p>Иней 2.</p>');
      await upsertOutboxItem({
        id: 'chapter:c2',
        kind: 'chapter_update',
        entityId: 'c2',
        bookId: 'b1',
        patch: { content: '<p>Иней 2.</p>', words: 2 },
        baseUpdatedAt: T1,
        baseContent: '<p>Исходник</p>',
        queuedAt: 1,
      });
      sendChapterPatch.mockResolvedValue({ status: 'saved', meta: { id: 'c1', words: 2, updated_at: T2 }, conflict: false });

      const res = await replaceBookMatches({
        bookId: 'b1',
        userId: 'u1',
        queryClient: client,
        replacement: 'Рута',
        targets: [
          { source: { kind: 'chapter', id: 'c1', title: 'Г1', html: '<p>Иней 1.</p>', updatedAt: T1 }, doc: d1, hits: findHits(d1, 'Иней') },
          {
            source: { kind: 'chapter', id: 'c2', title: 'Г2', html: '<p>Иней 2.</p>', updatedAt: T1, knownServerContent: '<p>Исходник</p>' },
            doc: d2,
            hits: findHits(d2, 'Иней'),
          },
        ],
      });

      expect(flush).toHaveBeenCalledTimes(1);
      expect(syncSaved).toHaveBeenCalledWith('chapter', 'c1', { content: '<p>Рута 1.</p>', updatedAt: T2, words: 2 });
      expect(syncQueued).toHaveBeenCalledWith('chapter', 'c2', {
        content: '<p>Рута 2.</p>', words: 2, baseUpdatedAt: T1, baseContent: '<p>Исходник</p>',
      });
      expect(res.queuedOffline).toBe(0);
      expect(res.queuedOnline).toBe(1);
    } finally {
      unregister();
    }
  });

  it('интеграция с useChapterAutosave: замена не откатывается старым pending и отправляется при онлайне', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    let autosave!: ChapterAutosave;

    function Host() {
      autosave = useChapterAutosave({ bookId: 'b1', userId: 'u1', isPro: true });
      return null;
    }

    try {
      await act(async () => {
        root.render(createElement(QueryClientProvider, { client }, createElement(Host)));
      });

      // 1) Неактивная глава c2 получила правку офлайн — лежит в chapterQueue.pending и outbox.
      online = false;
      act(() => { autosave.scheduleContent('c2', '<p>Иней в очереди.</p>'); });

      const doc2 = htmlToDoc('<p>Иней в очереди.</p>');
      let resOffline!: Awaited<ReturnType<typeof replaceBookMatches>>;
      await act(async () => {
        resOffline = await replaceBookMatches({
          bookId: 'b1',
          userId: 'u1',
          queryClient: client,
          replacement: 'Рута',
          targets: [{
            source: { kind: 'chapter', id: 'c2', title: 'Г2', html: '<p>Иней в очереди.</p>', updatedAt: T1, knownServerContent: '<p>База</p>' },
            doc: doc2,
            hits: findHits(doc2, 'Иней'),
          }],
        });
      });
      expect(resOffline.queuedOffline).toBe(1);

      // Сеть вернулась: flush отправляет именно заменённый текст, а не старый pending.
      online = true;
      sendChapterPatch.mockResolvedValue({ status: 'saved', meta: { id: 'c2', book_id: 'b1', words: 3, updated_at: T2 }, conflict: false });
      await act(async () => { await autosave.flush(); });

      expect(sendChapterPatch).toHaveBeenCalledWith(expect.objectContaining({
        id: 'c2',
        patch: { content: '<p>Рута в очереди.</p>', words: 3 },
      }));

      // 2) Онлайн-замена получила временный сетевой сбой: запись ставится в очередь активного автосохранения
      // (queuedOnline = 1), и useChapterAutosave её досылает, не оставляя застрявшей в outbox.
      sendChapterPatch.mockReset();
      sendChapterPatch
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce({ status: 'saved', meta: { id: 'c3', book_id: 'b1', words: 2, updated_at: T2 }, conflict: false });

      const doc3 = htmlToDoc('<p>Иней онлайн.</p>');
      let resTransient!: Awaited<ReturnType<typeof replaceBookMatches>>;
      await act(async () => {
        resTransient = await replaceBookMatches({
          bookId: 'b1',
          userId: 'u1',
          queryClient: client,
          replacement: 'Рута',
          targets: [{
            source: { kind: 'chapter', id: 'c3', title: 'Г3', html: '<p>Иней онлайн.</p>', updatedAt: T1 },
            doc: doc3,
            hits: findHits(doc3, 'Иней'),
          }],
        });
      });
      expect(resTransient.queuedOnline).toBe(1);
      expect(resTransient.queuedOffline).toBe(0);
      expect(autosave.hasUnsaved()).toBe(true);

      await act(async () => { await autosave.flush(); });
      expect(sendChapterPatch).toHaveBeenLastCalledWith(expect.objectContaining({
        id: 'c3',
        patch: { content: '<p>Рута онлайн.</p>', words: 2 },
      }));
      expect(autosave.hasUnsaved()).toBe(false);

      // 3) Неактивная глава c4 и сцена d4 имели в outbox правку метаданных (title/status) из другой страницы,
      // но ещё не лежали в pending: syncQueued сохраняет метаданные из outbox при отправке замены.
      sendChapterPatch.mockReset();
      sendDraftPatch.mockReset();
      await upsertOutboxItem({
        id: 'chapter:c4',
        kind: 'chapter_update',
        entityId: 'c4',
        bookId: 'b1',
        patch: { title: 'Переименована', status: 'done' },
        baseUpdatedAt: T1,
        baseContent: '<p>Иней мета.</p>',
        queuedAt: 1,
      });
      await upsertOutboxItem({
        id: 'draft:d4',
        kind: 'draft_update',
        entityId: 'd4',
        bookId: 'b1',
        patch: { title: 'Новое имя сцены' },
        baseUpdatedAt: T1,
        baseContent: '<p>Иней сцена.</p>',
        queuedAt: 1,
      });
      const doc4 = htmlToDoc('<p>Иней мета.</p>');
      const draftDoc4 = htmlToDoc('<p>Иней сцена.</p>');
      let resMeta!: Awaited<ReturnType<typeof replaceBookMatches>>;
      await act(async () => {
        resMeta = await replaceBookMatches({
          bookId: 'b1',
          userId: 'u1',
          queryClient: client,
          replacement: 'Рута',
          targets: [
            {
              source: { kind: 'chapter', id: 'c4', title: 'Переименована', html: '<p>Иней мета.</p>', updatedAt: T1 },
              doc: doc4,
              hits: findHits(doc4, 'Иней'),
            },
            {
              source: { kind: 'draft', id: 'd4', title: 'Новое имя сцены', html: '<p>Иней сцена.</p>', updatedAt: T1 },
              doc: draftDoc4,
              hits: findHits(draftDoc4, 'Иней'),
            },
          ],
        });
      });
      expect(resMeta.queuedOnline).toBe(2);

      sendChapterPatch.mockResolvedValueOnce({
        status: 'saved',
        meta: { id: 'c4', book_id: 'b1', title: 'Переименована', status: 'done', words: 2, updated_at: T2 },
        conflict: false,
      });
      sendDraftPatch.mockResolvedValueOnce({
        status: 'saved',
        scene: {
          id: 'd4', book_id: 'b1', user_id: 'u1', title: 'Новое имя сцены',
          content: '<p>Рута сцена.</p>', words: 2, position: 0, created_at: T1, updated_at: T2,
        },
        copy: null,
      });
      await act(async () => {
        await autosave.flush();
        await autosave.flushDraft();
      });

      expect(sendChapterPatch).toHaveBeenCalledWith(expect.objectContaining({
        id: 'c4',
        patch: { title: 'Переименована', status: 'done', content: '<p>Рута мета.</p>', words: 2 },
      }));
      expect(sendDraftPatch).toHaveBeenCalledWith(expect.objectContaining({
        id: 'd4',
        patch: { title: 'Новое имя сцены', content: '<p>Рута сцена.</p>', words: 2 },
      }));
      expect(await listOutboxItems('b1')).toEqual([]);

      // 4) Гонка 800ms throttle: правка c5 в офлайне ещё на таймере, но flushBookAutosave
      // синхронно сбрасывает таймер и дожидается записи в outbox до чтения корпуса.
      online = false;
      act(() => { autosave.scheduleContent('c5', '<p>Свежий Иней до таймера.</p>'); });
      const { flushBookAutosave } = await import('./bookSearchStore');
      await act(async () => { await flushBookAutosave('b1'); });
      const outboxAfterFlush = await listOutboxItems('b1');
      expect(outboxAfterFlush).toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: 'chapter:c5',
          kind: 'chapter_update',
          patch: expect.objectContaining({ content: '<p>Свежий Иней до таймера.</p>' }),
        }),
      ]));
    } finally {
      await act(async () => { root.unmount(); });
      el.remove();
    }
  });
});
