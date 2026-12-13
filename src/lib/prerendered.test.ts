// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isPrerenderKept, releasePrerender, settlePrerender } from './prerendered';

const page = (rootHtml: string, stale = false) => {
  const html = document.createElement('html');
  if (stale) html.classList.add('prerender-stale');
  const root = document.createElement('div');
  root.innerHTML = rootHtml;
  return { html, root };
};

describe('settlePrerender', () => {
  it('пререндер на месте: запоминает, не трогает разметку и переживает повторный рендер', () => {
    const { html, root } = page('<h1>Пишите роман</h1>');
    settlePrerender(root, html);
    expect(root.innerHTML).toBe('<h1>Пишите роман</h1>');
    expect(isPrerenderKept()).toBe(true);
    expect(isPrerenderKept()).toBe(true);
  });

  it('после первой страницы пререндер освобождён', () => {
    const { html, root } = page('<h1>Пишите роман</h1>');
    settlePrerender(root, html);
    releasePrerender();
    expect(isPrerenderKept()).toBe(false);
  });

  it('чужой маршрут (prerender-stale): очищает #root, снимает класс и не запоминает', () => {
    const { html, root } = page('<h1>Лендинг</h1>', true);
    settlePrerender(root, html);
    expect(root.innerHTML).toBe('');
    expect(html.classList.contains('prerender-stale')).toBe(false);
    expect(isPrerenderKept()).toBe(false);
  });

  it('пустой #root: пререндера нет, помнить нечего', () => {
    const { html, root } = page('');
    settlePrerender(root, html);
    expect(isPrerenderKept()).toBe(false);
  });

  it('следующий заход без пререндера не наследует прошлый флаг', () => {
    const first = page('<h1>x</h1>');
    settlePrerender(first.root, first.html);
    const second = page('');
    settlePrerender(second.root, second.html);
    expect(isPrerenderKept()).toBe(false);
  });
});
