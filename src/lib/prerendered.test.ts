// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { isPrerenderKept, releasePrerender, settlePrerender } from './prerendered';

const page = (rootHtml: string, stale = false) => {
  const html = document.createElement('html');
  if (stale) html.classList.add('prerender-stale');
  const body = document.createElement('body');
  const root = document.createElement('div');
  root.innerHTML = rootHtml;
  body.append(root);
  return { html, root, body };
};

// Слой с пререндером один на модуль: каждый тест убирает свой за собой.
afterEach(() => { releasePrerender(); });

describe('settlePrerender', () => {
  it('пререндер на месте: остаётся на экране рядом с пустым #root и переживает повторный рендер', () => {
    const { html, root, body } = page('<h1>Пишите роман</h1>');
    settlePrerender(root, html);
    // React заменит содержимое #root на «Загрузка…», поэтому разметка переезжает в соседний слой.
    expect(root.innerHTML).toBe('');
    expect(root.style.visibility).toBe('hidden');
    expect(body.firstElementChild!.innerHTML).toBe('<h1>Пишите роман</h1>');
    expect(isPrerenderKept()).toBe(true);
    expect(isPrerenderKept()).toBe(true);
  });

  it('страница готова: слой убран, #root снова виден', () => {
    const { html, root, body } = page('<h1>Пишите роман</h1>');
    settlePrerender(root, html);
    releasePrerender();
    expect(body.children).toHaveLength(1);
    expect(root.getAttribute('style')).toBeFalsy();
  });

  const showsAll = () => document.documentElement.classList.contains('lnd-show-all');

  // Высоты отложенных секций браузер только оценивает: пока читатель смотрит пререндер, любое его
  // действие включает настоящие высоты и в нём, и в странице под ним — иначе после подмены он в другом месте.
  it.each(['wheel', 'touchstart', 'pointerdown', 'keydown', 'scroll'])('действие читателя (%s) до появления страницы выключает отложенную отрисовку', (type) => {
    const { html, root } = page('<h1>Пишите роман</h1>');
    settlePrerender(root, html);
    expect(showsAll()).toBe(false);
    window.dispatchEvent(new Event(type));
    expect(showsAll()).toBe(true);
    document.documentElement.classList.remove('lnd-show-all');
  });

  it('страница уже прокручена без события (восстановление позиции): тоже выключает', () => {
    const { html, root } = page('<h1>Пишите роман</h1>');
    settlePrerender(root, html);
    Object.defineProperty(window, 'scrollY', { value: 1200, configurable: true });
    releasePrerender();
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    expect(showsAll()).toBe(true);
    document.documentElement.classList.remove('lnd-show-all');
  });

  it('читатель ничего не делал, и после подмены его действия уже не считаются', () => {
    const { html, root } = page('<h1>Пишите роман</h1>');
    settlePrerender(root, html);
    releasePrerender();
    window.dispatchEvent(new Event('wheel'));
    expect(showsAll()).toBe(false);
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
