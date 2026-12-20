// @vitest-environment jsdom
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi, afterEach } from 'vitest';
import { listenForPreloadError, resetChunkReloadGuard } from './chunkReload';
import { ErrorBoundary } from '../components/ErrorBoundary';
import * as prerendered from './prerendered';

vi.mock('./monitoring', () => ({ captureException: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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

// Firefox и Safari при переходе на другую страницу обрывают ещё грузящийся чанк.
const chunkFails = () => window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
const startLeaving = () => window.dispatchEvent(new Event('beforeunload'));
const later = () => { vi.useFakeTimers(); vi.setSystemTime(Date.now() + 60_000); };

it('чанк, оборванный переходом на другую страницу, не перезагружает: релоад отменил бы переход', () => {
  later();
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  resetChunkReloadGuard();
  listenForPreloadError();

  startLeaving();
  chunkFails();

  expect(reload).not.toHaveBeenCalled();
});

it('переход отменили — через несколько секунд неудачная загрузка снова лечится релоадом', () => {
  later();
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  resetChunkReloadGuard();
  listenForPreloadError();

  startLeaving();
  vi.advanceTimersByTime(11_000);
  chunkFails();

  expect(reload).toHaveBeenCalledOnce();
});

it('при уходе со страницы сообщение об ошибке загрузки не сменяет пререндер', async () => {
  later();
  vi.advanceTimersByTime(60_000);
  vi.useRealTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const release = vi.spyOn(prerendered, 'releasePrerender');
  listenForPreloadError();
  startLeaving();
  const Broken = () => { throw new TypeError('error loading dynamically imported module'); };

  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(ErrorBoundary, null, createElement(Broken))));

  expect(release).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
