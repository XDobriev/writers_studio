import { describe, it, expect, vi, beforeEach } from 'vitest';

const { insert } = vi.hoisted(() => ({ insert: vi.fn() }));
vi.mock('./supabase', () => ({
  supabase: {
    from: () => ({
      insert: (payload: unknown) => {
        insert(payload);
        return { select: () => ({ single: () => Promise.resolve({ data: payload, error: null }) }) };
      },
    }),
  },
}));

import { createBook } from './books';

describe('createBook: признак демо-книги', () => {
  beforeEach(() => insert.mockClear());

  it('передаёт is_sample для демо-книги', async () => {
    await createBook({ user_id: 'u', title: 'Демо', is_sample: true });
    expect(insert.mock.calls[0][0]).toMatchObject({ is_sample: true });
  });

  it('у обычной книги поля нет: её создание не зависит от новой колонки', async () => {
    await createBook({ user_id: 'u', title: 'Своя' });
    expect(insert.mock.calls[0][0]).not.toHaveProperty('is_sample');
  });
});
