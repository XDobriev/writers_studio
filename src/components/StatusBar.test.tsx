// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StatusBar } from './StatusBar';

let root: Root;
const mount = async (width: number) => {
  vi.stubGlobal('matchMedia', (query: string) => {
    const max = Number(/max-width: (\d+)px/.exec(query)?.[1] ?? Infinity);
    const min = Number(/min-width: (\d+)px/.exec(query)?.[1] ?? 0);
    return { matches: width <= max && width >= min, addEventListener() {}, removeEventListener() {} };
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(<StatusBar statusLabel="Сохранено · 16:16" todayWords={123} goalWords={1000} streak={12} />));
  return host.querySelector('.status')!.textContent!.replace(/\s/g, ' ');
};
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

describe('строка состояния редактора', () => {
  it('на телефоне короткая, чтобы уместиться без прокрутки вбок', async () => {
    const text = await mount(440);
    expect(text).toContain('сегодня 123/1 000');
    expect(text).not.toContain('слов');
  });

  it('на телефоне правка цели тоже короткая', async () => {
    await mount(440);
    const goal = document.querySelector<HTMLElement>('.status [role="button"]')!;
    await act(async () => goal.click());
    expect(document.querySelector('.status input')).toBeTruthy();
    expect(document.querySelector('.status')!.textContent).not.toContain('слов');
  });

  it('на телефоне боком цель короткая, но кнопки на месте', async () => {
    expect(await mount(667)).toContain('сегодня 123/1 000');
    expect(document.querySelector('.status')!.textContent).not.toContain('1 000 слов');
    expect(document.querySelector('[aria-label="Шрифт редактора"]')).toBeTruthy();
  });

  it('на компьютере полная', async () => {
    expect(await mount(1440)).toContain('сегодня · 123/1 000 слов');
  });
});
