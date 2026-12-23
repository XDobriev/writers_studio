// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OtherChapterPanel } from './OtherChapterPanel';

const chapters = [
  { id: 'c1', title: 'Дамба' },
  { id: 'c2', title: 'Журнал смотрителя' },
  { id: 'c3', title: 'Прилив' },
];
const content = vi.hoisted(() => ({
  state: null as null | ((id: string) => { data?: { content: string }; isPending: boolean; isError: boolean }),
}));
vi.mock('../lib/queries', () => ({
  useChapters: () => ({ data: chapters }),
  useChapterContent: (id: string | undefined) => content.state!(id ?? ''),
}));

let root: Root | null = null;
let container: HTMLDivElement;

function render(bookId: string, chapterId?: string) {
  content.state ??= (id) => ({ data: { content: `<p>Текст ${id}</p>` }, isPending: false, isError: false });
  if (!root) {
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  }
  act(() => root!.render(<OtherChapterPanel bookId={bookId} chapterId={chapterId} />));
}

const select = () => container.querySelector('select')!;
const choose = (id: string) => act(() => {
  select().value = id;
  select().dispatchEvent(new Event('change', { bubbles: true }));
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  content.state = null;
  document.body.innerHTML = '';
});

describe('другая глава в правой панели', () => {
  it('открывает предыдущую главу и не предлагает открытую в редакторе', () => {
    render('book-a', 'c2');
    expect(select().value).toBe('c1');
    expect([...select().options].map((o) => o.value)).toEqual(['c1', 'c3']);
    expect(container.textContent).toContain('Текст c1');
  });

  it('пустая строка между сценами не схлопывается', () => {
    content.state = () => ({ data: { content: '<p>Раз.</p><p></p><p>Два.</p>' }, isPending: false, isError: false });
    render('book-blank', 'c2');
    const blank = container.querySelectorAll('.rp-chapter-text p')[1];
    // Высоту jsdom не считает: проверяем, что на пустой абзац действует правило с высотой.
    const css = readFileSync('src/styles/design-system.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const tall = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selectors, body]) => selectors.includes('.rp-chapter-text') && /min-height/.test(body))
      .some(([, selectors]) => blank.matches(selectors.trim()));
    expect(tall).toBe(true);
  });

  it('у первой главы открывает следующую', () => {
    render('book-b', 'c1');
    expect(select().value).toBe('c2');
  });

  it('помнит выбор, а когда выбранную открыли в редакторе, показывает соседнюю', () => {
    render('book-c', 'c1');
    choose('c3');
    expect(container.textContent).toContain('Текст c3');
    render('book-c', 'c3');
    expect(select().value).toBe('c2');
    render('book-c', 'c1');
    expect(select().value).toBe('c3');
  });

  it('только чтение: разметка очищена, править нечего', () => {
    content.state = () => ({ data: { content: '<p>Ключ<img src=x onerror="alert(1)"></p>' }, isPending: false, isError: false });
    render('book-d', 'c2');
    expect(container.innerHTML).not.toContain('onerror');
    expect(container.querySelector('[contenteditable], textarea')).toBeNull();
  });

  it('не выдаёт загрузку и ошибку за пустую главу', () => {
    content.state = () => ({ isPending: true, isError: false });
    render('book-e', 'c2');
    expect(container.textContent).toContain('Загрузка');
    content.state = () => ({ isPending: false, isError: true });
    render('book-e', 'c2');
    expect(container.textContent).toContain('Не удалось загрузить главу');
    content.state = () => ({ data: { content: '<p></p>' }, isPending: false, isError: false });
    render('book-e', 'c2');
    expect(container.textContent).toContain('В этой главе пока нет текста');
  });
});
