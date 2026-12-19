// @vitest-environment jsdom
// Переход из поиска по книге: тот самый фрагмент, и ни одна буква главы не тронута.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RichEditor, type Editor } from './RichEditor';
import { findHits, htmlToDoc } from '../lib/bookSearch';
import { SearchJumpContext, type SearchJump } from '../lib/searchJump';

// Глава кончается списком: редактор дописывает за ним пустой абзац — это не должно стать правкой.
const HTML = '<p>кот раз</p><p>кот два</p><ul><li><p>кот три</p></li></ul>';

const jumpTo = (index: number, extra: Partial<SearchJump> = {}): SearchJump => ({
  ...findHits(htmlToDoc(HTML), 'кот')[index], index, kind: 'chapter', id: 'c1', query: 'кот', nonce: 1, ...extra,
});

let root: Root;
let host: HTMLDivElement;
let editor: Editor;
const onChange = vi.fn();
const done = vi.fn();
const scrolled = vi.fn<(el: Element) => void>();

const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

async function render(jump: SearchJump | null, props: { contentReady?: boolean; value?: string; contentKey?: string } = {}) {
  await act(async () => {
    root.render(
      <SearchJumpContext.Provider value={{ jump, done }}>
        <RichEditor value={props.value ?? HTML} contentReady={props.contentReady ?? true} onChange={onChange}
          contentKey={props.contentKey ?? 'c1'} onEditor={(e) => { if (e) editor = e; }} />
      </SearchJumpContext.Provider>,
    );
  });
  await wait();
}

const active = () => [...host.querySelectorAll('.book-search-active')].map((e) => e.textContent).join('');
const all = () => host.querySelectorAll('.ProseMirror-search-match').length;
const cursorAt = () => ({ from: editor.state.selection.from, empty: editor.state.selection.empty });
const nthFrom = (n: number) => findHits(editor.state.doc, 'кот')[n].from;
const pressEscape = () => {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  act(() => { document.body.dispatchEvent(event); });
  return event;
};

beforeEach(() => {
  onChange.mockClear();
  done.mockClear();
  scrolled.mockClear();
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled(this); };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('открытие главы', () => {
  // Редактор дописывает за списком пустой абзац — это не правка автора и не повод сохранять.
  it('кончающейся списком не считается правкой', async () => {
    await render(null);
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    await act(async () => { editor.commands.setTextSelection(2); });
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => { editor.commands.insertContent('ой '); });
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe('переход к совпадению', () => {
  it('выделяет выбранное, подсвечивает все, прокручивает к нему и не меняет текст', async () => {
    await render(jumpTo(1));

    expect(active()).toBe('кот');
    expect(all()).toBe(3);
    expect(cursorAt()).toEqual({ from: nthFrom(1), empty: true });
    expect(scrolled).toHaveBeenCalled();
    expect(scrolled.mock.calls.at(-1)![0].classList.contains('book-search-active')).toBe(true);
    expect(done).toHaveBeenCalledWith(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('ждёт, пока придёт текст главы', async () => {
    await render(jumpTo(2), { contentReady: false, value: '' });
    expect(done).not.toHaveBeenCalled();

    await render(jumpTo(2));
    expect(cursorAt().from).toBe(nthFrom(2));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('второй переход внутри открытой главы тоже срабатывает', async () => {
    await render(jumpTo(0));
    await render(jumpTo(2, { nonce: 2 }));
    expect(cursorAt().from).toBe(nthFrom(2));
  });

  it('чужую главу не трогает', async () => {
    await render(jumpTo(1, { id: 'c2' }));
    expect(all()).toBe(0);
    expect(done).not.toHaveBeenCalled();
  });

  // Лист свободной сцены даёт редактору ключ с приставкой.
  it('срабатывает в свободной сцене', async () => {
    await render(jumpTo(1, { kind: 'draft', id: 'd1' }), { contentKey: 'draft-d1' });
    expect(active()).toBe('кот');
    expect(done).toHaveBeenCalledWith(true);
  });

  it('фрагмента больше нет — сообщает и ничего не подсвечивает', async () => {
    await render(jumpTo(1, { before: 'совсем другое начало ', after: ' и другой конец' }));
    expect(done).toHaveBeenCalledWith(false);
    expect(all()).toBe(0);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('подсветка гаснет после первой правки текста', async () => {
    await render(jumpTo(1));
    await act(async () => { editor.commands.insertContent('ой '); });
    expect(all()).toBe(0);
    expect(active()).toBe('');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('подсветка гаснет по Esc, и клавиша считается занятой', async () => {
    await render(jumpTo(1));
    expect(pressEscape().defaultPrevented).toBe(true);
    expect(all()).toBe(0);
    expect(active()).toBe('');
    expect(onChange).not.toHaveBeenCalled();
    // Подсветки нет — Esc свободен для «Фокуса» и панелей.
    expect(pressEscape().defaultPrevented).toBe(false);
  });
});
