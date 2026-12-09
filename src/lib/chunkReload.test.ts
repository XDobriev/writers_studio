// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { listenForPreloadError } from './chunkReload';

it('неудачная загрузка раздела перезагружает страницу и не превращает import() в undefined', () => {
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  listenForPreloadError();

  // Vite бросает ошибку из import(), только если событие не отменили.
  const event = new Event('vite:preloadError', { cancelable: true });
  window.dispatchEvent(event);

  expect(reload).toHaveBeenCalledOnce();
  expect(event.defaultPrevented).toBe(false);
  vi.unstubAllGlobals();
});
