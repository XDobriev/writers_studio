import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {} }));

import { createVersionKeepAlive } from './versions';

afterEach(() => { vi.unstubAllGlobals(); });

describe('createVersionKeepAlive', () => {
  // Без сети отказ fetch при уходе со страницы не должен остаться необработанным.
  it('без сети не бросает в пустоту', async () => {
    // Не vi.fn: шпион сам подписывается на возвращённый промис, и отказ считался бы обработанным.
    let sent = 0;
    vi.stubGlobal('fetch', () => { sent += 1; return Promise.reject(new TypeError('Failed to fetch')); });
    createVersionKeepAlive('c1', 'u1', '<p>Текст</p>', 1, 'http://sb.test', 'anon', 't');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent).toBe(1);
  });
});
