import { describe, it, expect, vi, beforeEach } from 'vitest';

// Повтор офлайн-создания, которое уже дошло (ответ потерялся или отправила другая вкладка):
// триггер лимита срабатывает раньше проверки уникальности и отвечает plan_limit, а не 23505.
const { create, update, existing } = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), existing: vi.fn() }));
vi.mock('./supabase', () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: existing }) }) }) },
}));
vi.mock('./repository', async (orig) => ({
  ...(await orig<typeof import('./repository')>()),
  createRepository: () => ({ create, update }),
}));

import { createCharacter } from './characters';
import { createTimelineEvent } from './timeline';

const planLimit = Object.assign(new Error('plan_limit'), { code: 'P0001' });

beforeEach(() => {
  create.mockReset().mockRejectedValue(planLimit);
  update.mockReset().mockResolvedValue({ id: 'x1' });
  existing.mockReset();
});

describe.each([
  ['персонаж', () => createCharacter('b1', 'u1', { id: 'x1', position: 3 })],
  ['событие', () => createTimelineEvent('b1', 'u1', { id: 'x1', position: 3 })],
])('повтор создания: %s', (_name, send) => {
  it('запись уже на сервере — это успех, а не отказ по лимиту', async () => {
    existing.mockResolvedValue({ data: { id: 'x1' }, error: null });

    await expect(send()).resolves.toEqual({ id: 'x1' });
    expect(update).toHaveBeenCalledWith('x1', { position: 3 });
  });

  it('записи на сервере нет — остаётся отказ по лимиту', async () => {
    existing.mockResolvedValue({ data: null, error: null });

    await expect(send()).rejects.toBe(planLimit);
    expect(update).not.toHaveBeenCalled();
  });
});
