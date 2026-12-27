import { describe, it, expect, vi, beforeEach } from 'vitest';

// Создание главы дошло до сервера, а ответ потерялся: повтор получает 23505 (L-27).
const db = vi.hoisted(() => ({ insert: vi.fn(), read: vi.fn(), update: vi.fn() }));
const createVersion = vi.hoisted(() => vi.fn());
const recordOfflineConflict = vi.hoisted(() => vi.fn());

vi.mock('./supabase', () => ({
  supabase: {
    from: () => ({
      insert: () => ({ select: () => ({ single: db.insert }) }),
      select: () => ({ eq: () => ({ maybeSingle: db.read }) }),
      update: (fields: object) => {
        const filters: Record<string, unknown> = {};
        const q = {
          eq: (k: string, v: unknown) => { filters[k] = v; return q; },
          select: () => ({ single: () => db.update(fields, filters) }),
        };
        return q;
      },
    }),
  },
}));
vi.mock('./versions', () => ({ createVersion }));
vi.mock('./offlineStore', async (orig) => ({
  ...(await orig<typeof import('./offlineStore')>()),
  recordOfflineConflict,
}));

import { createChapter } from './chapters';

const retry = () => createChapter('b1', 'u1', { id: 'c1', title: 'Глава', content: '<p>Моё</p>' });
const serverRow = (content: string, updated_at = 'v2') =>
  ({ data: { content, created_at: 'v1', updated_at }, error: null });

beforeEach(() => {
  vi.clearAllMocks();
  db.insert.mockResolvedValue({ data: null, error: { code: '23505' } });
  db.update.mockResolvedValue({ data: { id: 'c1' }, error: null });
  createVersion.mockResolvedValue(undefined);
});

describe('повтор создания главы после потерянного ответа', () => {
  it('чужой текст сохраняется версией, запись идёт с условием по updated_at', async () => {
    db.read.mockResolvedValue(serverRow('<p>Чужое</p>'));
    await retry();
    expect(createVersion).toHaveBeenCalledWith(
      'c1', 'u1', '<p>Чужое</p>', 1, 'manual', expect.stringContaining('Из другого окна'),
    );
    expect(recordOfflineConflict).toHaveBeenCalledWith(
      expect.objectContaining({ bookId: 'b1', chapterId: 'c1', chapterTitle: 'Глава' }),
    );
    expect(db.update).toHaveBeenCalledWith(
      { title: 'Глава', content: '<p>Моё</p>' }, { id: 'c1', updated_at: 'v2' },
    );
  });

  it('главу вставила соседняя вкладка со своим текстом — он сохраняется версией', async () => {
    db.read.mockResolvedValue(serverRow('<p>Чужое</p>', 'v1'));
    await retry();
    expect(createVersion).toHaveBeenCalledWith('c1', 'u1', '<p>Чужое</p>', 1, 'manual', expect.any(String));
  });

  it('на сервере наш же текст до дописанного — версии нет', async () => {
    db.read.mockResolvedValue(serverRow('<p>М</p>', 'v1'));
    await retry();
    expect(createVersion).not.toHaveBeenCalled();
    expect(db.update).toHaveBeenCalled();
  });

  it('текст тот же (сменили только статус) — версии нет', async () => {
    db.read.mockResolvedValue(serverRow('<p>Моё</p>'));
    await retry();
    expect(createVersion).not.toHaveBeenCalled();
  });

  it('версия не записалась — главу не трогаем', async () => {
    db.read.mockResolvedValue(serverRow('<p>Чужое</p>'));
    createVersion.mockRejectedValue(new Error('нет сети'));
    await expect(retry()).rejects.toThrow('нет сети');
    expect(db.update).not.toHaveBeenCalled();
  });

  it('главу изменили между чтением и записью — ошибка, запись останется в очереди', async () => {
    db.read.mockResolvedValue(serverRow('<p>Чужое</p>'));
    db.update.mockResolvedValue({ data: null, error: { code: 'PGRST116' } });
    await expect(retry()).rejects.toMatchObject({ code: 'PGRST116' });
  });
});
