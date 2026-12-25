import { describe, it, expect, vi, beforeEach } from 'vitest';

type Char = { id: string; avatar_url: string | null };
type CleanupRow = { id: number; bucket_id: string; object_name: string };
const { calls, state, captureException } = vi.hoisted(() => ({
  calls: {
    rpc: [] as [string, unknown][],
    copy: [] as [string, string, string][],
    update: [] as unknown[],
    remove: [] as [string, string[]][],
    delete: [] as [string, string][],
  },
  state: {
    mapBgUrl: null as string | null,
    chars: [] as Char[],
    failCopy: new Set<string>(),
    failRpc: new Set<string>(),
    throwRpc: new Set<string>(),
    failRemove: new Set<string>(),
    throwRemove: new Set<string>(),
    failDeleteBook: false,
    cleanupPages: [] as CleanupRow[][],
  },
  captureException: vi.fn(),
}));

vi.mock('./monitoring', () => ({ captureException }));
vi.mock('./supabase', async (importOriginal) => {
  const { storagePathFromPublicUrl } = await importOriginal<typeof import('./supabase')>();
  const PUBLIC = 'https://x.test/storage/v1/object/public';
  // Мини-query builder: books → одна строка с map_bg_url; characters → state.chars с аватаром.
  const from = (table: string) => {
    let isDelete = false;
    const b = {
      select: () => b,
      eq: (_col: string, val: string) => {
        calls.delete.push([table, val]);
        return b;
      },
      not: () => b,
      delete: () => { isDelete = true; return b; },
      insert: (item: unknown) => ({
        select: () => ({
          single: async () => ({
            data: { id: 'created-book-id', title: 'Новая книга', ...(item as object) },
            error: null,
          }),
        }),
      }),
      update: (patch: unknown) => { calls.update.push(patch); return b; },
      single: async () => ({ data: { id: 'b2', map_bg_url: state.mapBgUrl }, error: null }),
      then: (resolve: (v: unknown) => void) => {
        if (table === 'books' && isDelete && state.failDeleteBook) {
          return resolve({ data: null, error: new Error('delete book failed') });
        }
        return resolve({ data: table === 'characters' ? state.chars.filter((c) => c.avatar_url) : [], error: null });
      },
    };
    return b;
  };
  const supabase = {
    rpc: async (name: string, args: unknown) => {
      calls.rpc.push([name, args]);
      if (state.throwRpc.has(name)) throw new Error('network down');
      if (state.failRpc.has(name)) return { data: null, error: new Error('rpc error') };
      if (name === 'list_book_storage_cleanup') {
        const afterId = (args as { p_after_id?: number } | null)?.p_after_id ?? 0;
        const page = state.cleanupPages.shift() ?? [];
        return { data: page.filter((row) => row.id > afterId), error: null };
      }
      return { data: null, error: null };
    },
    from,
    auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
    storage: {
      from: (bucket: string) => ({
        copy: async (src: string, dest: string) => {
          calls.copy.push([bucket, src, dest]);
          return { error: state.failCopy.has(src) ? new Error('boom') : null };
        },
        remove: async (paths: string[]) => {
          calls.remove.push([bucket, paths]);
          if (state.throwRemove.has(bucket)) throw new Error('storage network error');
          if (state.failRemove.has(bucket)) return { data: null, error: new Error('storage error') };
          return { data: paths.map((name) => ({ name })), error: null };
        },
        getPublicUrl: (p: string) => ({ data: { publicUrl: `${PUBLIC}/${bucket}/${p}` } }),
      }),
    },
  };
  return { supabase, ensureAuthReady: async () => {}, storagePathFromPublicUrl };
});

import { createBookWithSeriesTransfer, deleteBook, duplicateBookContent, removeMapBackgroundFile } from './books';
import { storagePathFromPublicUrl } from './supabase';

const OPTS = { characters: true, locationsMap: true, notes: false, timeline: false, encyclopedia: false };
const AV = 'https://x/storage/v1/object/public/character-avatars';

beforeEach(() => {
  calls.rpc = []; calls.copy = []; calls.update = []; calls.remove = []; calls.delete = [];
  state.mapBgUrl = null; state.chars = []; state.failCopy = new Set(); state.failRpc = new Set();
  state.throwRpc = new Set(); state.failRemove = new Set(); state.throwRemove = new Set(); state.failDeleteBook = false;
  state.cleanupPages = [];
  captureException.mockReset();
});

describe('storagePathFromPublicUrl', () => {
  it('путь без ?t= и с раскодированием', () => {
    expect(storagePathFromPublicUrl('https://x/storage/v1/object/public/map-backgrounds/u1/b1/background?t=5', 'map-backgrounds'))
      .toBe('u1/b1/background');
    expect(storagePathFromPublicUrl('https://x/public/character-avatars/u1/%D0%90.webp', 'character-avatars')).toBe('u1/А.webp');
  });
  it('чужой бакет или пусто → null', () => {
    expect(storagePathFromPublicUrl('https://x/public/book-covers/u1/c.webp', 'map-backgrounds')).toBeNull();
    expect(storagePathFromPublicUrl(null, 'map-backgrounds')).toBeNull();
  });
});

describe('создание книги с продолжением серии', () => {
  it.each([[true, true], [false, false], [undefined, false]])('энциклопедия: выбор %s уходит в базу как %s', async (encyclopedia, sent) => {
    await createBookWithSeriesTransfer(
      { user_id: 'u1', title: 'Том 2', cover: '#111', goal: 1 } as Parameters<typeof createBookWithSeriesTransfer>[0],
      { enabled: true, sourceBookId: 'b1', timeline: true, encyclopedia },
    );
    expect(calls.rpc[0]).toEqual(['duplicate_book_content', expect.objectContaining({ p_source: 'b1', p_timeline: true, p_encyclopedia: sent })]);
  });
});

describe('duplicateBookContent: фон карты', () => {
  it('копирует файл фона в папку новой книги', async () => {
    state.mapBgUrl = 'https://x/storage/v1/object/public/map-backgrounds/u1/b1/background?t=1';
    await duplicateBookContent('b1', 'b2', 'u1', { ...OPTS, characters: false });
    expect(calls.copy).toEqual([['map-backgrounds', 'u1/b1/background', 'u1/b2/background']]);
    expect(calls.update).toHaveLength(1);
    expect(JSON.stringify(calls.update[0])).toContain('map-backgrounds/u1/b2/background?t=');
  });

  it('без фона и без переноса карты — ничего не копирует', async () => {
    await duplicateBookContent('b1', 'b2', 'u1', { ...OPTS, characters: false });
    state.mapBgUrl = 'https://x/public/map-backgrounds/u1/b1/background';
    await duplicateBookContent('b1', 'b2', 'u1', { ...OPTS, characters: false, locationsMap: false });
    expect(calls.copy).toEqual([]);
  });

  it('сбой копирования не валит создание книги', async () => {
    state.mapBgUrl = 'https://x/public/map-backgrounds/u1/b1/background';
    state.failCopy.add('u1/b1/background');
    await expect(duplicateBookContent('b1', 'b2', 'u1', { ...OPTS, characters: false })).resolves.toBeUndefined();
    expect(calls.update).toEqual([]);
  });
});

describe('duplicateBookContent: аватары персонажей', () => {
  it('копирует чужие аватары под id копий и перешивает одним RPC', async () => {
    state.chars = [
      { id: 'n1', avatar_url: `${AV}/u1/o1.webp?t=1` },   // ссылка на файл оригинала → копировать
      { id: 'n2', avatar_url: `${AV}/u1/n2.jpg` },        // уже свой файл → пропустить
      { id: 'n3', avatar_url: null },                      // без аватара
    ];
    await duplicateBookContent('b1', 'b2', 'u1', { ...OPTS, locationsMap: false });
    expect(calls.copy).toEqual([['character-avatars', 'u1/o1.webp', 'u1/n1.webp']]);
    const remap = calls.rpc.find(([name]) => name === 'remap_character_avatars');
    expect(remap?.[1]).toMatchObject({ p_book: 'b2' });
    const map = (remap?.[1] as { p_map: Record<string, string> }).p_map;
    expect(Object.keys(map)).toEqual(['n1']);
    expect(map.n1).toMatch(/character-avatars\/u1\/n1\.webp\?t=\d+$/);
  });

  it('несколько файлов: упавшая копия не попадает в перешивку, остальные — да', async () => {
    state.chars = [
      { id: 'n1', avatar_url: `${AV}/u1/o1.webp` },
      { id: 'n2', avatar_url: `${AV}/u1/o2.webp` },
    ];
    state.failCopy.add('u1/o1.webp');
    await duplicateBookContent('b1', 'b2', 'u1', { ...OPTS, locationsMap: false });
    const map = (calls.rpc.find(([n]) => n === 'remap_character_avatars')?.[1] as { p_map: Record<string, string> }).p_map;
    expect(Object.keys(map)).toEqual(['n2']);
  });

  it('персонажи не переносятся или аватаров нет — RPC перешивки не вызывается', async () => {
    state.chars = [{ id: 'n1', avatar_url: `${AV}/u1/o1.webp` }];
    await duplicateBookContent('b1', 'b2', 'u1', { ...OPTS, characters: false, locationsMap: false });
    state.chars = [];
    await duplicateBookContent('b1', 'b2', 'u1', { ...OPTS, locationsMap: false });
    expect(calls.rpc.map(([n]) => n)).toEqual(['duplicate_book_content', 'duplicate_book_content']);
  });
});

describe('deleteBook: очистка файлов книги в Storage', () => {
  it('удаляет файлы владельца, активного и убранного соавторов из всех бакетов и подтверждает очистку', async () => {
    state.cleanupPages = [[
      { id: 1, bucket_id: 'chapter-images', object_name: 'u1/b9/a.webp' },
      { id: 2, bucket_id: 'chapter-images', object_name: 'coauthor-active/b9/b.png' },
      { id: 3, bucket_id: 'chapter-images', object_name: 'coauthor-removed/b9/c.webp' },
      { id: 4, bucket_id: 'map-backgrounds', object_name: 'u1/b9/background' },
      { id: 5, bucket_id: 'character-avatars', object_name: 'coauthor-removed/ch1.webp' },
    ]];

    await deleteBook('b9');

    await vi.waitFor(() => {
      expect(calls.rpc.filter(([name]) => name === 'ack_book_storage_cleanup')).toHaveLength(3);
    });
    expect(calls.rpc[0]).toEqual(['list_book_storage_cleanup', { p_book: 'b9', p_after_id: 0 }]);
    expect(calls.remove).toEqual([
      ['chapter-images', ['u1/b9/a.webp', 'coauthor-active/b9/b.png', 'coauthor-removed/b9/c.webp']],
      ['map-backgrounds', ['u1/b9/background']],
      ['character-avatars', ['coauthor-removed/ch1.webp']],
    ]);
    expect(calls.rpc).toContainEqual([
      'ack_book_storage_cleanup',
      { p_book: 'b9', p_bucket: 'chapter-images', p_names: ['u1/b9/a.webp', 'coauthor-active/b9/b.png', 'coauthor-removed/b9/c.webp'] },
    ]);
    expect(captureException).not.toHaveBeenCalled();
  });

  it('режет удаление больше 25 файлов на батчи и забирает следующую страницу по курсору p_after_id', async () => {
    const page1 = Array.from({ length: 500 }, (_, i) => ({
      id: i + 1,
      bucket_id: 'chapter-images',
      object_name: `u1/b9/f${i}.webp`,
    }));
    const page2 = [{ id: 501, bucket_id: 'chapter-images', object_name: 'e1/b9/last.webp' }];
    state.cleanupPages = [page1, page2];

    await deleteBook('b9');

    await vi.waitFor(() => {
      expect(calls.remove).toHaveLength(21);
    });
    expect(calls.remove.slice(0, 20).every(([bucket, paths]) => bucket === 'chapter-images' && paths.length === 25)).toBe(true);
    expect(calls.remove[20]).toEqual(['chapter-images', ['e1/b9/last.webp']]);
    expect(calls.rpc.filter(([name]) => name === 'list_book_storage_cleanup')).toEqual([
      ['list_book_storage_cleanup', { p_book: 'b9', p_after_id: 0 }],
      ['list_book_storage_cleanup', { p_book: 'b9', p_after_id: 500 }],
    ]);
  });

  it('при сбое всей первой страницы в одном бакете курсор доходит до следующей страницы и чистит остальные бакеты', async () => {
    const page1 = Array.from({ length: 500 }, (_, i) => ({
      id: i + 1,
      bucket_id: 'chapter-images',
      object_name: `u1/b9/f${i}.webp`,
    }));
    const page2 = [{ id: 501, bucket_id: 'map-backgrounds', object_name: 'u1/b9/background' }];
    state.cleanupPages = [page1, page2];
    state.failRemove.add('chapter-images');

    await expect(deleteBook('b9')).resolves.toBeUndefined();
    await vi.waitFor(() => {
      expect(calls.rpc).toContainEqual([
        'ack_book_storage_cleanup',
        { p_book: 'b9', p_bucket: 'map-backgrounds', p_names: ['u1/b9/background'] },
      ]);
    });
    expect(calls.remove.at(-1)).toEqual(['map-backgrounds', ['u1/b9/background']]);
    expect(calls.rpc.filter(([name]) => name === 'list_book_storage_cleanup')).toEqual([
      ['list_book_storage_cleanup', { p_book: 'b9', p_after_id: 0 }],
      ['list_book_storage_cleanup', { p_book: 'b9', p_after_id: 500 }],
    ]);
  });

  it('сбой list_book_storage_cleanup не ломает удаление книги', async () => {
    state.failRpc.add('list_book_storage_cleanup');

    await expect(deleteBook('b9')).resolves.toBeUndefined();
    await vi.waitFor(() => expect(captureException).toHaveBeenCalledTimes(1));
    expect(calls.delete).toContainEqual(['books', 'b9']);
    expect(calls.remove).toEqual([]);
  });

  it('сетевое исключение в RPC очистки не ломает удаление книги', async () => {
    state.throwRpc.add('list_book_storage_cleanup');

    await expect(deleteBook('b9')).resolves.toBeUndefined();
    await vi.waitFor(() => expect(captureException).toHaveBeenCalledTimes(1));
    expect(calls.delete).toContainEqual(['books', 'b9']);
  });

  it('сбой Storage remove в одном бакете не ломает удаление книги и не мешает чистить остальные бакеты', async () => {
    state.cleanupPages = [[
      { id: 1, bucket_id: 'chapter-images', object_name: 'u1/b9/a.webp' },
      { id: 2, bucket_id: 'map-backgrounds', object_name: 'u1/b9/background' },
    ]];
    state.failRemove.add('chapter-images');

    await expect(deleteBook('b9')).resolves.toBeUndefined();
    await vi.waitFor(() => {
      expect(calls.rpc).toContainEqual([
        'ack_book_storage_cleanup',
        { p_book: 'b9', p_bucket: 'map-backgrounds', p_names: ['u1/b9/background'] },
      ]);
    });
    expect(calls.remove).toEqual([
      ['chapter-images', ['u1/b9/a.webp']],
      ['map-backgrounds', ['u1/b9/background']],
    ]);
    // Упавший бакет не подтверждён, ошибка ушла в Sentry.
    expect(calls.rpc.some(([n, a]) => n === 'ack_book_storage_cleanup' && (a as { p_bucket: string }).p_bucket === 'chapter-images')).toBe(false);
    expect(captureException).toHaveBeenCalledTimes(1);
  });

  it('исключение при Storage remove в одном бакете не мешает чистить остальные бакеты и не ломает удаление книги', async () => {
    state.cleanupPages = [[
      { id: 1, bucket_id: 'chapter-images', object_name: 'u1/b9/a.webp' },
      { id: 2, bucket_id: 'map-backgrounds', object_name: 'u1/b9/background' },
    ]];
    state.throwRemove.add('chapter-images');

    await expect(deleteBook('b9')).resolves.toBeUndefined();
    await vi.waitFor(() => {
      expect(calls.rpc).toContainEqual([
        'ack_book_storage_cleanup',
        { p_book: 'b9', p_bucket: 'map-backgrounds', p_names: ['u1/b9/background'] },
      ]);
    });
    expect(captureException).toHaveBeenCalledTimes(1);
  });

  it('сбой ack_book_storage_cleanup не ломает удаление книги', async () => {
    state.cleanupPages = [[{ id: 1, bucket_id: 'chapter-images', object_name: 'u1/b9/a.webp' }]];
    state.failRpc.add('ack_book_storage_cleanup');

    await expect(deleteBook('b9')).resolves.toBeUndefined();
    await vi.waitFor(() => expect(captureException).toHaveBeenCalledTimes(1));
    expect(calls.remove).toEqual([['chapter-images', ['u1/b9/a.webp']]]);
  });

  it('при ошибке удаления самой книги очистка файлов не запускается', async () => {
    state.failDeleteBook = true;
    state.cleanupPages = [[{ id: 1, bucket_id: 'chapter-images', object_name: 'u1/b9/a.webp' }]];

    await expect(deleteBook('b9')).rejects.toThrow('delete book failed');
    await Promise.resolve();
    expect(calls.rpc).toEqual([]);
    expect(calls.remove).toEqual([]);
  });
});

describe('removeMapBackgroundFile', () => {
  it('удаляет файл фона карты при ручном сбросе фона', async () => {
    removeMapBackgroundFile('u1', 'b9');
    await Promise.resolve();
    expect(calls.remove).toEqual([['map-backgrounds', ['u1/b9/background']]]);
  });
});

describe('createBookWithSeriesTransfer', () => {
  it('создает книгу и копирует контент при активном переносе серии', async () => {
    const book = await createBookWithSeriesTransfer(
      { user_id: 'u1', title: 'Том 2' },
      { enabled: true, sourceBookId: 'b1', characters: true },
    );
    expect(book).toMatchObject({ id: 'created-book-id', title: 'Том 2' });
    expect(calls.rpc.some(([name]) => name === 'duplicate_book_content')).toBe(true);
  });

  it('откатывает книгу через deleteBook при сбое копирования серии', async () => {
    state.failRpc.add('duplicate_book_content');
    await expect(
      createBookWithSeriesTransfer(
        { user_id: 'u1', title: 'Том 2' },
        { enabled: true, sourceBookId: 'b1', characters: true },
      ),
    ).rejects.toThrow('rpc error');

    expect(calls.delete).toContainEqual(['books', 'created-book-id']);
  });
});

