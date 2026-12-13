// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it } from 'vitest';
import { act, createElement, lazy, Suspense } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PageMotion } from './PageMotion';
import { settlePrerender } from '../lib/prerendered';

let root: Root;
let host: HTMLDivElement;

function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root.render(createElement(PageMotion, null, createElement('span', null, 'страница'))); });
  return (host.firstElementChild as HTMLElement).style.opacity;
}

const prerenderOnScreen = () => {
  const html = document.createElement('html');
  const prerendered = document.createElement('div');
  prerendered.innerHTML = '<h1>Пререндер</h1>';
  settlePrerender(prerendered, html);
};

afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('PageMotion и пререндер лендинга', () => {
  it('без пререндера страница входит с нуля, как раньше', () => {
    expect(mount()).toBe('0');
  });

  it('пререндер уже на экране: страница не гаснет до нуля, иначе LCP ждёт затухания', () => {
    prerenderOnScreen();
    expect(mount()).toBe('1');
  });

  it('страница с ленивым содержимым: пока оно грузится, дерево отбрасывается, а пререндер всё равно учтён', async () => {
    prerenderOnScreen();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    let release: (c: () => null) => void = () => {};
    const Lazy = lazy(() => new Promise<{ default: () => null }>((resolve) => { release = (c) => resolve({ default: c }); }));
    act(() => {
      root.render(createElement(Suspense, { fallback: createElement('i') },
        createElement(PageMotion, null, createElement(Lazy))));
    });
    await act(async () => { release(() => null); });
    const wrapper = host.querySelector('div') as HTMLElement;
    expect(wrapper.style.opacity).toBe('1');
  });

  it('это одноразово: следующая страница входит с нуля', () => {
    prerenderOnScreen();
    mount();
    act(() => root.unmount());
    host.remove();
    expect(mount()).toBe('0');
  });
});
