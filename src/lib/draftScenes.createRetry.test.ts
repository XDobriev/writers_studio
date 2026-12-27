import { beforeEach, describe, expect, it, vi } from 'vitest';

// Сцену, созданную без сети, отправили сразу две вкладки: второй сервер отвечает 23505.
const db = vi.hoisted(() => ({ scene: {} as Record<string, unknown>, copies: [] as Record<string, unknown>[], onRead: () => {} }));
vi.mock('./supabase', () => ({
  supabase: {
    from: () => ({
      insert: (row: Record<string, unknown>) => ({ select: () => ({ single: async () => {
        if (row.id === db.scene.id) return { data: null, error: { code: '23505', message: 'duplicate' } };
        db.copies.push(row);
        return { data: row, error: null };
      } }) }),
      select: () => ({ eq: () => ({ order: () => ({ order: async () => ({ data: [], error: null }) }), maybeSingle: async () => {
        const data = { ...db.scene };
        db.onRead();
        return { data, error: null };
      } }) }),
      update: (patch: object) => {
        const filters: [string, unknown][] = [];
        const q = {
          eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
          select: () => ({ maybeSingle: async () => {
            if (!filters.every(([k, v]) => db.scene[k] === v)) return { data: null, error: null };
            Object.assign(db.scene, patch, { updated_at: 'v9' });
            return { data: { ...db.scene }, error: null };
          } }),
        };
        return q;
      },
    }),
  },
}));

import { createDraftScene } from './draftScenes';

const send = (content: string) => createDraftScene('b1', 'u1', { id: 'd1', title: 'Сцена', content });
beforeEach(() => {
  db.scene = { id: 'd1', book_id: 'b1', title: 'Сцена', content: '<p>Соседняя вкладка</p>', position: 0, created_at: 'v1', updated_at: 'v1' };
  db.copies = [];
  db.onRead = () => {};
});

describe('сцену уже создала соседняя вкладка', () => {
  it('её текст сохраняется копией, в сцене — наш', async () => {
    await send('<p>Моё</p>');
    expect(db.copies.map((c) => c.content)).toEqual(['<p>Соседняя вкладка</p>']);
    expect(db.scene.content).toBe('<p>Моё</p>');
  });

  it('наш текст содержит её целиком — копии нет', async () => {
    await send('<p>Соседняя вкладка и дальше</p>');
    expect(db.copies).toEqual([]);
    expect(db.scene.content).toBe('<p>Соседняя вкладка и дальше</p>');
  });

  it('пока сверяли, она дописала — не перезаписываем, повтор разберёт', async () => {
    db.onRead = () => Object.assign(db.scene, { content: '<p>Соседняя вкладка дописала</p>', updated_at: 'v2' });
    await expect(send('<p>Соседняя вкладка и дальше</p>')).rejects.toThrow('изменилась');
    expect(db.scene.content).toBe('<p>Соседняя вкладка дописала</p>');
  });
});
