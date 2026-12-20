// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { findHits, findPlainHits, htmlToDoc } from './bookSearch';
import type { SearchSource } from './bookSearchSources';
import { registerOpenEditorReplace } from './bookSearchStore';
import { clearOfflineStore, getCachedChapterContent, listOutboxItems } from './offlineStore';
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
const announceChapterSaved = vi.fn();

vi.mock('./supabase', () => ({ supabase: {} }));
vi.mock('./chapterSignal', () => ({
  announceChapterSaved: (...args: unknown[]) => announceChapterSaved(...args),
}));
vi.mock('./chapterSync', () => ({
  sendChapterPatch: (...args: unknown[]) => sendChapterPatch(...args),
  sendDraftPatch: (...args: unknown[]) => sendDraftPatch(...args),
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

const T1 = '2026-12-01T10:00:00.000Z';
const T2 = '2026-12-02T10:00:00.000Z';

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
  announceChapterSaved.mockReset();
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
      description: 'Союз Стена и Иней', type: 'character', chapter_id: 'c1', position: 0,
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
      queuedOffline: 0,
      failedTitles: [],
    });
    expect(announceChapterSaved).toHaveBeenCalledWith('c1');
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

  it('открытую главу отдаёт живому редактору и не шлёт sendChapterPatch напрямую', async () => {
    const chHtml = '<p>Иней в комнате.</p>';
    const chDoc = htmlToDoc(chHtml);
    const chSource: SearchSource = { kind: 'chapter', id: 'c1', title: 'Глава 1', html: chHtml, updatedAt: T1 };
    const applied = vi.fn(() => true);
    const unregister = registerOpenEditorReplace(applied);
    try {
      const res = await replaceBookMatches({
        bookId: 'b1',
        userId: 'u1',
        queryClient: client,
        replacement: 'Рута',
        targets: [{ source: chSource, doc: chDoc, hits: findHits(chDoc, 'Иней') }],
      });
      expect(applied).toHaveBeenCalledWith('chapter', 'c1', '<p>Рута в комнате.</p>');
      expect(sendChapterPatch).not.toHaveBeenCalled();
      expect(res.chaptersUpdated).toBe(1);
      expect(res.replacedHits).toBe(1);
    } finally {
      unregister();
    }
  });

  it('без сети складывает замены глав, сцен и хронологии в outbox', async () => {
    online = false;
    const chHtml = '<p>Иней здесь.</p>';
    const chDoc = htmlToDoc(chHtml);
    const ev: TimelineEvent = {
      id: 'e1', book_id: 'b1', user_id: 'u1', era: '', title: 'Иней',
      description: '', type: 'plot', chapter_id: null, position: 0, created_at: T1, updated_at: T1,
    };

    const res = await replaceBookMatches({
      bookId: 'b1',
      userId: 'u1',
      queryClient: client,
      replacement: 'Рута',
      targets: [
        { source: { kind: 'chapter', id: 'c1', title: 'Глава 1', html: chHtml, updatedAt: T1 }, doc: chDoc, hits: findHits(chDoc, 'Иней') },
        { source: { kind: 'timeline', id: 'e1', title: ev.title, html: '', timelineEvent: ev }, hits: findPlainHits(ev.title, 'Иней', 'title') },
      ],
    });

    expect(res.queuedOffline).toBe(2);
    expect(sendChapterPatch).not.toHaveBeenCalled();
    expect(updateTimelineEvent).not.toHaveBeenCalled();
    const outbox = await listOutboxItems('b1');
    expect(outbox.map((i) => i.kind).sort()).toEqual(['chapter_update', 'timeline_update']);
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

  it('конфликт свободной сцены считается отдельно от конфликтов глав', async () => {
    const draftHtml = '<p>Иней здесь.</p>';
    const draftDoc = htmlToDoc(draftHtml);
    sendDraftPatch.mockResolvedValue({
      status: 'saved',
      scene: { id: 'd1', book_id: 'b1', user_id: 'u1', title: 'Набросок', content: '<p>Рута здесь.</p>', words: 2, position: 0, created_at: T1, updated_at: T2 },
      copy: { id: 'd-copy', book_id: 'b1', user_id: 'u1', title: 'Набросок (копия)', content: '<p>Чужой</p>', words: 1, position: 1, created_at: T2, updated_at: T2 },
    });

    const res = await replaceBookMatches({
      bookId: 'b1',
      userId: 'u1',
      queryClient: client,
      replacement: 'Рута',
      targets: [{
        source: { kind: 'draft', id: 'd1', title: 'Набросок', html: draftHtml, updatedAt: T1 },
        doc: draftDoc,
        hits: findHits(draftDoc, 'Иней'),
      }],
    });

    expect(res.conflicts).toBe(0);
    expect(res.draftConflicts).toBe(1);
  });
});
