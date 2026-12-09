import { describe, it, expect, vi } from 'vitest';
import { hasAnyCharacter } from './characters';

const { calls } = vi.hoisted(() => ({ calls: [] as unknown[][] }));

vi.mock('./supabase', () => {
  const query = {
    select: (...args: unknown[]) => (calls.push(['select', ...args]), query),
    eq: (...args: unknown[]) => (calls.push(['eq', ...args]), query),
    limit: () => Promise.resolve({ data: [], error: null }),
  };
  return { supabase: { from: () => query }, storagePathFromPublicUrl: () => null };
});

describe('hasAnyCharacter', () => {
  it('персонажи демо-книги не считаются: автор их не добавлял', async () => {
    await expect(hasAnyCharacter('u-1')).resolves.toBe(false);

    expect(calls).toContainEqual(['select', 'id, books!inner(is_sample)']);
    expect(calls).toContainEqual(['eq', 'books.is_sample', false]);
    expect(calls).toContainEqual(['eq', 'user_id', 'u-1']);
  });
});
