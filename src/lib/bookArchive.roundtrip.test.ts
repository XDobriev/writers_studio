// @vitest-environment jsdom
// Скачать архив и восстановить книгу: содержимое то же, id новые, исходная книга не тронута (F-25).
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown> & { id: string };
const h = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  files: new Map<string, ArrayBuffer>(),
  uploads: [] as string[],
  failInsert: '' as string,
  failUpload: false,
  /** Сеть пропала: удаление тоже не доходит. */
  failDelete: false,
  /** Последняя запись дошла, а ответ потерялся. */
  loseLastReply: false,
  /** Выполняется перед сбоем вставки: «в это время в другой вкладке». */
  beforeFail: undefined as (() => void) | undefined,
  outbox: [] as unknown[],
  offline: false,
}));

vi.mock('./supabase', () => {
  const BASE = 'https://store.test/';
  function query(table: string) {
    const rows = () => (h.tables[table] ??= []);
    let filter = (_: Record<string, unknown>) => true;
    let result = () => ({ data: rows().filter(filter) as unknown, error: null as unknown });
    const q = {
      select: () => q,
      order: () => q,
      limit: () => q,
      eq: (column: string, value: unknown) => { const prev = filter; filter = (r) => prev(r) && r[column] === value; return q; },
      range: (from: number, to: number) => {
        // Потолок ответа сервера: 1000 строк.
        const page = () => rows().filter(filter).sort((a, b) => String(a.id).localeCompare(String(b.id))).slice(from, Math.min(to + 1, from + 1000));
        return Promise.resolve({ data: page(), error: null });
      },
      maybeSingle: () => Promise.resolve({ data: rows().find(filter) ?? null, error: null }),
      single: () => { const { data, error } = result(); return Promise.resolve({ data: (data as unknown[])[0], error }); },
      insert: (value: Record<string, unknown> | Record<string, unknown>[]) => {
        const list = [value].flat().map((r) => ({ id: `new-${table}`, ...r }));
        const failed = h.failInsert === table;
        if (failed) h.beforeFail?.();
        if (!failed) rows().push(...list);
        result = () => ({ data: list, error: failed ? { message: 'boom', code: '500' } : null });
        return q;
      },
      update: (patch: Record<string, unknown>) => {
        result = () => {
          const hit = rows().filter(filter);
          hit.forEach((r) => Object.assign(r, patch));
          return { data: hit, error: h.loseLastReply && 'imported_words' in patch ? { message: 'Failed to fetch' } : null };
        };
        return q;
      },
      delete: () => {
        result = () => {
          if (h.failDelete) return { data: null, error: { message: 'Failed to fetch' } };
          const gone = rows().filter(filter).map((r) => r.id);
          for (const name of Object.keys(h.tables)) h.tables[name] = h.tables[name].filter((r) => !gone.includes(name === 'books' ? r.id : r.book_id));
          return { data: null, error: null };
        };
        return q;
      },
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad),
    };
    return q;
  }
  return {
    ensureAuthReady: vi.fn(),
    storagePathFromPublicUrl: () => null,
    supabase: {
      from: query,
      rpc: () => Promise.resolve({ data: [], error: null }),
      storage: {
        from: (bucket: string) => ({
          upload: async (path: string, file: File) => {
            // Как политики хранилища: портрет — только существующему герою, фон и картинки — существующей книге.
            const [, second, third] = path.split('/');
            const owner = bucket === 'character-avatars' ? h.tables.characters.some((c) => c.id === second.split('.')[0])
              : bucket === 'book-covers' || (!!third && h.tables.books.some((b) => b.id === second));
            if (h.failUpload || !owner) return { error: { message: 'no' } };
            h.uploads.push(`${bucket}/${path}`);
            h.files.set(`${BASE}${bucket}/${path}`, await file.arrayBuffer());
            return { error: null };
          },
          getPublicUrl: (path: string) => ({ data: { publicUrl: `${BASE}${bucket}/${path}` } }),
        }),
      },
    },
  };
});
vi.mock('./offlineStore', async (original) => ({ ...(await original<object>()), listOutboxItems: () => Promise.resolve(h.outbox) }));
vi.mock('./useOnlineStatus', async (original) => ({ ...(await original<object>()), isNavigatorOffline: () => h.offline }));

import JSZip from 'jszip';
import { ARCHIVE_TABLES } from './bookArchive';
import { buildBookArchive, UNSENT_EDITS } from './bookArchiveExport';
import { writeDraft } from './chapterDrafts';
import { trackPlanLimit } from './planLimitRejections';
import { cleanUnfinishedBooks } from './unfinishedRestore';
import { openArchive, restoreArchive } from './bookArchiveRestore';
import { planLimits } from './profiles';

const png = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, n, 1, 2, 3, 4, 5, 6, 7, 8]).buffer as ArrayBuffer;
const URLS = {
  cover: 'https://store.test/book-covers/u/1.png', map: 'https://store.test/map-backgrounds/u/b/background?t=1',
  face: 'https://store.test/character-avatars/u/h1.png?t=5', pic: 'https://store.test/chapter-images/u/b/a.png?x=1&y=2',
};
const TASKS = '<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Дело</p></div></li></ul>';
const own = { book_id: 'b', user_id: 'u' };

beforeEach(() => {
  h.uploads = []; h.outbox = []; h.failInsert = ''; h.failUpload = false; h.failDelete = false; h.loseLastReply = false; h.beforeFail = undefined; h.offline = false; localStorage.clear();
  h.files = new Map(Object.values(URLS).map((url, i) => [url, png(i)]));
  vi.stubGlobal('fetch', async (url: string) => {
    const data = h.files.get(url);
    return { ok: !!data, arrayBuffer: async () => data };
  });
  h.tables = {
    books: [{
      id: 'b', user_id: 'u', title: 'Равновесие нарушено', author: 'Х. Д.', genre: 'Фэнтези', genres: ['Фэнтези'], goal: 90000, daily_goal: 500,
      cover: URLS.cover, map_bg_url: URLS.map, map_template: 'coast', share_token: 'tok-7731', series_id: 's', words: 7, imported_words: 0,
    }],
    chapters: [
      { ...own, id: 'c2', title: 'Вторая', content: '<p>Конец</p>', words: 1, status: 'draft', synopsis: '', position: 5, created_at: '2' },
      { ...own, id: 'c1', title: 'Первая', content: `<p style="text-align: center;">Начало <strong>пути</strong></p><img src="${URLS.pic.replace('&', '&amp;')}" alt="Карта">${TASKS}`, words: 6, status: 'done', synopsis: 'Синопсис', position: 0, created_at: '1' },
    ],
    draft_scenes: [{ ...own, id: 'd1', title: 'Сцена', content: '<p>Вне глав</p>', words: 2, position: 0 }],
    characters: ['h1', 'h2', 'h3', 'h4'].map((id, i) => ({
      ...own, id, name: `Герой ${i + 1}`, aliases: i ? [] : ['Рысь'], role: i ? 'minor' : 'protagonist', age: i ? null : 27, quote: 'Q', appearance: 'A',
      personality: 'P', interior_life: 'I', exterior_life: 'E', gap: 'G', backstory: 'B', notes: 'N', position: i, avatar_url: i ? null : URLS.face,
    })),
    chapter_characters: [{ ...own, id: 'l1', chapter_id: 'c1', character_id: 'h1', is_pov: true, auto_detected: false, manually_added: true }],
    character_relationships: [{ ...own, id: 'r1', char_a_id: 'h1', char_b_id: 'h2', label_a: 'первый видит', label_b: 'второй видит', is_secret: true }],
    character_relationship_events: [
      { ...own, id: 'e1', relationship_id: 'r1', chapter_id: 'c2', chapter_title: 'Вторая', label_a: 'враг', label_b: 'друг', is_secret: false, note: 'Ссора' },
      { ...own, id: 'e2', relationship_id: 'r1', chapter_id: null, chapter_title: 'Удалённая', label_a: 'x', label_b: 'y', is_secret: false, note: '' },
    ],
    locations: ['p1', 'p2'].map((id, i) => ({ ...own, id, name: `Место ${i}`, description: 'D', type: 'castle', role: 'R', size: 1.5, x: 0.1, y: i ? null : 0.2, position: i })),
    location_connections: [{ ...own, id: 'k1', from_id: 'p1', to_id: 'p2', label: 'Тракт', style: 'river' }],
    map_stamps: Array.from({ length: 1203 }, (_, i) => ({ ...own, id: `s${i}`, type: 'cave', size: 2, x: i / 1203, y: 0.5 })),
    notes: [{ ...own, id: 'n1', chapter_id: 'c1', kind: 'custom', text: 'Заметка', custom_color: '#fff', custom_label: 'Моя', position: 0, created_at: '2026-01-02T03:04:05Z' }],
    timeline_events: [{ ...own, id: 't1', chapter_id: 'c1', title: 'Обвал', description: 'D', type: 'world', era: 'До', position: 0, character_ids: ['h2', 'h1'], location_id: 'p2' }],
    encyclopedia_articles: [
      { ...own, id: 'a1', title: 'Синяя папка', aliases: ['папка Лунина', 'папка'], category: 'Улики', body: 'Картонная.\n\nЗавязки оторваны.', match_lowercase: true, created_at: '1' },
      { ...own, id: 'a2', title: 'Совет', aliases: [], category: null, body: '', match_lowercase: false, created_at: '2' },
    ],
  };
});

const load = async () => {
  const { blob, missing } = await buildBookArchive('b', new Date(0));
  return { missing, file: new File([await blob.arrayBuffer()], 'книга.zip') };
};
const restore = async (paid = true) => {
  const archive = await openArchive((await load()).file);
  return restoreArchive({ archive, title: 'Копия', userId: 'u', limits: planLimits(paid) });
};

/** Содержимое книги без id: ссылки заменены номером строки, на которую ведут, картинки — байтами. */
function content(bookId: string) {
  const at = new Map<string, string>();
  const order = (rows: Row[]) => [...rows].sort((a, b) =>
    Number(a.position ?? a.x ?? 0) - Number(b.position ?? b.x ?? 0) || String(a.chapter_title ?? '').localeCompare(String(b.chapter_title ?? '')));
  const lists = ARCHIVE_TABLES.map((t) => [t, order((h.tables[t] as Row[]).filter((r) => r.book_id === bookId))] as const);
  for (const [t, rows] of lists) rows.forEach((r, i) => at.set(r.id, `${t}#${i}`));
  const bytes = (url: string) => { const f = h.files.get(url.replaceAll('&amp;', '&').replace(/\?t=\d+$/, (m) => (h.files.has(url) ? m : ''))); return f ? `bytes:${new Uint8Array(f)[4]}` : url; };
  return Object.fromEntries(lists.map(([t, rows]) => [t, rows.map(({ id: _i, book_id: _b, user_id: _u, created_at, position: _p, ...rest }) => ({
    ...Object.fromEntries(Object.entries(rest).map(([k, v]) => [k,
      Array.isArray(v) ? v.map((x) => at.get(x as string) ?? x) : typeof v !== 'string' ? v : at.get(v) ?? (k === 'avatar_url' ? bytes(v) : v.replace(/src="([^"]+)"/g, (_m, u: string) => `src="${bytes(u)}"`))])),
    ...(t === 'notes' && { created_at }),
  }))]));
}
/** Стороны пары могли поменяться местами вместе с подписями: сравниваем «кто как видит». */
function views(bookId: string) {
  const name = new Map((h.tables.characters as Row[]).map((c) => [c.id, c.name]));
  const pairs = new Map((h.tables.character_relationships as Row[]).filter((r) => r.book_id === bookId).map((r) => [r.id, r]));
  const see = (pair: Row, row: Row) => ({ [name.get(pair.char_a_id as string) as string]: row.label_a, [name.get(pair.char_b_id as string) as string]: row.label_b });
  const events = (h.tables.character_relationship_events as Row[]).filter((e) => e.book_id === bookId)
    .map((e) => ({ title: e.chapter_id ? 'глава' : e.chapter_title, note: e.note, ...see(pairs.get(e.relationship_id as string)!, e) }))
    .sort((a, b) => String(a.title).localeCompare(String(b.title)));
  return { pairs: [...pairs.values()].map((p) => see(p, p)), events };
}

describe('полный архив туда и обратно', () => {
  it('восстанавливает всё содержимое, исходная книга не меняется', async () => {
    const before = structuredClone(h.tables);
    const { book, skippedImages } = await restore();
    expect(skippedImages).toBe(0);
    expect(book).toMatchObject({ title: 'Копия', author: 'Х. Д.', genres: ['Фэнтези'], goal: 90000, daily_goal: 500, map_template: 'coast', imported_words: 7, words: 7 });
    expect(book.share_token ?? null).toBeNull();
    expect(book.series_id ?? null).toBeNull();

    const pairless = (c: ReturnType<typeof content>) => ({ ...c, character_relationships: c.character_relationships.length, character_relationship_events: c.character_relationship_events.length });
    expect(pairless(content(book.id))).toEqual(pairless(content('b')));
    expect(views(book.id)).toEqual(views('b'));
    // Больше тысячи значков: обычный список оборвался бы.
    expect(content(book.id).map_stamps).toHaveLength(1203);

    for (const [table, rows] of Object.entries(before)) {
      expect(h.tables[table].filter((r) => r.book_id === 'b' || r.id === 'b'), table).toEqual(rows);
    }
    // Ни одна строка новой книги не ссылается на старую, картинки лежат в своих файлах.
    const fresh = JSON.stringify(Object.values(h.tables).flat().filter((r) => r.book_id === book.id));
    for (const url of Object.values(URLS)) expect(fresh).not.toContain(url.split('?')[0]);
    expect(h.uploads.map((p) => p.split('/')[0]).sort()).toEqual(['book-covers', 'chapter-images', 'character-avatars', 'map-backgrounds']);
  });

  it('в архиве есть рукопись для чтения без студии, ссылки на картинки внутри архива', async () => {
    const zip = await JSZip.loadAsync(await (await load()).file.arrayBuffer());
    const md = await zip.file('Рукопись.md')!.async('string');
    expect(md).toContain('# Равновесие нарушено');
    expect(md.indexOf('Первая')).toBeLessThan(md.indexOf('Вторая'));
    expect(md).toContain('Герой 1');
    expect(md).toMatch(/!\[Карта\]\(images\/\d+\.png\)/);
    expect(await zip.file('Сцены вне глав.md')!.async('string')).toContain('Вне глав');
    const json = await zip.file('archive.json')!.async('string');
    expect(json).not.toContain('tok-7731');
    expect(json).not.toContain('store.test');
  });

  it('на Free восстанавливает рукопись целиком и первых трёх героев', async () => {
    const { book } = await restore(false);
    const mine = (t: string) => h.tables[t].filter((r) => r.book_id === book.id);
    expect(mine('chapters')).toHaveLength(2);
    expect(mine('characters').map((c) => c.name)).toEqual(['Герой 1', 'Герой 2', 'Герой 3']);
  });

  it('сбой записи убирает недоделанную книгу', async () => {
    const archive = await openArchive((await load()).file);
    h.failInsert = 'timeline_events';
    await expect(restoreArchive({ archive, title: 'Копия', userId: 'u', limits: planLimits(true) })).rejects.toThrow('boom');
    expect(h.tables.books.map((b) => b.id)).toEqual(['b']);
    expect(h.tables.chapters.every((c) => c.book_id === 'b')).toBe(true);
  });

  it('сеть пропала и удалить не вышло: автор предупреждён, следующий заход на полку убирает книгу', async () => {
    const archive = await openArchive((await load()).file);
    h.failInsert = 'timeline_events';
    h.failDelete = true;
    await expect(restoreArchive({ archive, title: 'Копия', userId: 'u', limits: planLimits(true) }))
      .rejects.toThrow('На полке могла остаться книга «Не восстановлена до конца: Копия»');
    expect(h.tables.books.map((b) => b.title)).toEqual(['Равновесие нарушено', 'Не восстановлена до конца: Копия']);
    expect(await cleanUnfinishedBooks('u')).toBe(false);
    h.failDelete = false;
    expect(await cleanUnfinishedBooks('другой')).toBe(false);
    expect(h.tables.books).toHaveLength(2);
    expect(await cleanUnfinishedBooks('u')).toBe(true);
    expect(h.tables.books.map((b) => b.id)).toEqual(['b']);
    expect(await cleanUnfinishedBooks('u')).toBe(false);
  });

  it('книгу прошлой попытки убирает и повтор; переименованную автором не трогает', async () => {
    const archive = await openArchive((await load()).file);
    const again = () => restoreArchive({ archive, title: 'Копия', userId: 'u', limits: planLimits(true) });
    h.failInsert = 'timeline_events';
    h.failDelete = true;
    await expect(again()).rejects.toThrow();
    h.failInsert = '';
    h.failDelete = false;
    await again();
    expect(h.tables.books.map((b) => b.title)).toEqual(['Равновесие нарушено', 'Копия']);

    h.failInsert = 'timeline_events';
    h.failDelete = true;
    await expect(again()).rejects.toThrow();
    h.tables.books[2].title = 'Допишу сам';
    h.failDelete = false;
    await cleanUnfinishedBooks('u');
    expect(h.tables.books.map((b) => b.title)).toEqual(['Равновесие нарушено', 'Копия', 'Допишу сам']);
  });

  it('книгу переименовали, пока она восстанавливалась, и запись сорвалась: это не успех', async () => {
    const archive = await openArchive((await load()).file);
    h.failInsert = 'timeline_events';
    h.beforeFail = () => { h.tables.books[1].title = 'Моя'; };
    await expect(restoreArchive({ archive, title: 'Копия', userId: 'u', limits: planLimits(true) }))
      .rejects.toThrow('«Моя» осталась на полке, но в ней не всё из архива');
    expect(h.tables.books.map((b) => b.title)).toEqual(['Равновесие нарушено', 'Моя']);
  });

  it('полка в другой вкладке не мешает: отметка ставится под замком, занятый замок она пропускает', async () => {
    const held = new Set<string>();
    const marked: boolean[] = [];
    const locks = {
      request: async (name: string, a: unknown, b?: (lock: unknown) => Promise<unknown>) => {
        if (b) return b(held.has(name) ? null : {});
        marked.push(localStorage.getItem('as-unfinished-restore') !== null);
        held.add(name);
        try { return await (a as () => Promise<unknown>)(); } finally { held.delete(name); }
      },
    };
    vi.stubGlobal('navigator', { onLine: true, userAgent: 'test', locks });
    const archive = await openArchive((await load()).file);
    let shelf: Promise<boolean> | undefined;
    h.failInsert = 'timeline_events';
    h.failDelete = true;
    h.beforeFail = () => { shelf = cleanUnfinishedBooks('u'); };
    await expect(restoreArchive({ archive, title: 'Копия', userId: 'u', limits: planLimits(true) })).rejects.toThrow('могла остаться');
    expect(marked).toEqual([false]);
    expect(await shelf).toBe(false);
    h.failDelete = false;
    expect(await cleanUnfinishedBooks('u')).toBe(true);
    expect(h.tables.books).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it('последний ответ потерялся, а книга готова: это успех, её никто не удаляет', async () => {
    h.loseLastReply = true;
    const { book } = await restore();
    expect(book.title).toBe('Копия');
    await cleanUnfinishedBooks('u');
    expect(h.tables.books.map((b) => b.id)).toEqual(['b', book.id]);
  });

  it('порядок связей и значков сохраняется: у строк одной пачки разное время', async () => {
    const { book } = await restore();
    const times = h.tables.map_stamps.filter((r) => r.book_id === book.id).map((r) => r.created_at);
    expect(new Set(times).size).toBe(1203);
    expect([...times].sort()).toEqual(times);
  });

  it('картинка не скачалась: в архиве ссылка; не загрузилась: книга без неё и счётчик', async () => {
    h.files.delete(URLS.pic);
    const { missing, file } = await load();
    expect(missing).toBe(1);
    const archive = await openArchive(file);
    expect(archive.rows.chapters[0].content).toContain(URLS.pic.replace('&', '&amp;'));
    h.failUpload = true;
    const { book, skippedImages } = await restoreArchive({ archive, title: 'Копия', userId: 'u', limits: planLimits(true) });
    expect(skippedImages).toBe(3);
    expect(book).toMatchObject({ cover: '', map_bg_url: null });
    expect(h.tables.chapters.find((c) => c.book_id === book.id && c.title === 'Первая')!.content).toContain(URLS.pic.replace('&', '&amp;'));
  });

  it('скрипт из чужого архива в главу не попадает', async () => {
    h.tables.chapters[0].content = '<p onclick="x()">Текст</p><script>alert(1)</script><img src="x" onerror="alert(1)">';
    const { book } = await restore();
    const html = h.tables.chapters.filter((c) => c.book_id === book.id).map((c) => c.content).join('');
    expect(html).toContain('<p>Текст</p>');
    expect(html).not.toMatch(/script|onclick|onerror/);
  });

  /** Правка так и не ушла: архив сначала ждёт отправку. */
  const expectUnsent = async () => {
    vi.useFakeTimers();
    try {
      const refused = expect(load()).rejects.toThrow(UNSENT_EDITS);
      await vi.advanceTimersByTimeAsync(11_000);
      await refused;
    } finally { vi.useRealTimers(); }
  };

  it('правка ещё отправляется: архив дожидается её', async () => {
    h.outbox = [{ id: 'x' }];
    setTimeout(() => { h.outbox = []; }, 100);
    await load();
  });

  it('без сети и с неотправленными правками архив не собирает', async () => {
    h.outbox = [{ id: 'x' }];
    await expectUnsent();
    h.outbox = [];
    writeDraft('c2', '<p>Конец, которого нет на сервере</p>', null);
    await expect(load()).rejects.toThrow('В «Вторая» есть текст, который ещё не дошёл до сервера');
    writeDraft('c2', '<p>Конец</p>', null);
    await load();
    h.offline = true;
    await expect(load()).rejects.toThrow('нужен интернет');
  });

  it('записи, отклонённые лимитом Free, архив не задерживают: их число названо', async () => {
    const item = { id: 'x', kind: 'character_create' };
    h.outbox = [item];
    trackPlanLimit(item as never, { code: 'P0001', message: 'plan_limit' });
    expect((await buildBookArchive('b')).rejected).toBe(1);
    h.outbox = [item, { id: 'y' }];
    await expectUnsent();
    trackPlanLimit(item as never);
  });

  it('не ZIP и чужой ZIP объясняет', async () => {
    await expect(openArchive(new File(['текст'], 'a.zip'))).rejects.toThrow('не открывается как ZIP');
    const other = new JSZip().file('a.md', '#');
    await expect(openArchive(new File([await other.generateAsync({ type: 'arraybuffer' })], 'a.zip'))).rejects.toThrow('не архив книги');
  });
});
