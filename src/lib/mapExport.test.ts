// Фон карты не должен держать выгрузку, если его адрес не отвечает.
import { describe, expect, it, vi } from 'vitest';
import type { Book } from './supabase';
import { generateMapPngBuffer } from './mapExport';

describe('generateMapPngBuffer: фон по неотвечающему адресу', () => {
  it('запрашивается с ограничением по времени', async () => {
    const signal = new AbortController().signal;
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(signal);
    const fetchMock = vi.fn().mockRejectedValue(new DOMException('', 'TimeoutError'));
    vi.stubGlobal('fetch', fetchMock);
    try {
      // Дальше рисуется на canvas, которого здесь нет: важен только запрос фона.
      await generateMapPngBuffer({ map_bg_url: 'https://example.test/bg.png', title: 'Книга' } as Book, [], []).catch(() => undefined);
      expect(fetchMock).toHaveBeenCalledWith('https://example.test/bg.png', { signal });
      expect(timeout).toHaveBeenCalledWith(30_000);
    } finally {
      timeout.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
