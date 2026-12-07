// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NameSuggestionList } from './NameSuggestionList';

const db = vi.hoisted(() => ({
  listMatchableCharacters: vi.fn(),
  loadChapterTexts: vi.fn(),
}));
vi.mock('../lib/crossrefs', () => db);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let el: HTMLDivElement;
const onAdd = vi.fn();

beforeEach(() => {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  onAdd.mockClear();
  db.listMatchableCharacters.mockReset().mockResolvedValue([]);
  db.loadChapterTexts.mockReset().mockResolvedValue(['Он ждал Аню. Позвал Аню. Ани нет.']);
});

afterEach(() => {
  act(() => root.unmount());
  el.remove();
});

const render = (name: string, { searchSignal = 0, aliases = [] as string[] } = {}) =>
  act(async () => {
    root.render(
      <NameSuggestionList character={{ id: 'c', name, aliases }} bookId="book" searchSignal={searchSignal} onAdd={onAdd} />,
    );
  });

const button = (text: string) =>
  Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.startsWith(text));
const checkboxes = () => Array.from(el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));

describe('NameSuggestionList', () => {
  it('для короткого имени список виден сразу и добавляет отмеченные формы', async () => {
    await render('Аня');

    expect(el.textContent).toContain('Он ждал Аню');
    expect(checkboxes().map((c) => c.checked)).toEqual([true, true]);

    act(() => checkboxes()[1].click());
    act(() => button('Добавить 1')!.click());
    expect(onAdd).toHaveBeenCalledWith(['Аню']);
  });

  it('после добавления формы из списка уходят', async () => {
    await render('Аня');
    await render('Аня', { aliases: ['Аню', 'Ани'] });

    expect(el.textContent).toBe('');
  });

  it('«Скрыть» убирает список', async () => {
    await render('Аня');
    act(() => button('Скрыть')!.click());

    expect(el.textContent).toBe('');
  });

  it('длинному имени без тёзок главы не читаются', async () => {
    await render('Наташа');

    expect(db.loadChapterTexts).not.toHaveBeenCalled();
    expect(el.textContent).toBe('');
  });

  it('по кнопке пустой результат сообщается', async () => {
    await render('Наташа', { searchSignal: 1 });

    expect(el.textContent).toContain('Вариантов не найдено');
  });

  it('о тёзках подсказывает, что добавить', async () => {
    db.listMatchableCharacters.mockResolvedValue([{ id: 'other', user_id: 'u', name: 'Мира Соколова', aliases: [] }]);
    db.loadChapterTexts.mockResolvedValue([]);
    await render('Мира Ветрова');

    expect(el.textContent).toContain('«Мира» есть и у другого персонажа');
  });

  it('без сети молчит, а по кнопке объясняет', async () => {
    db.loadChapterTexts.mockRejectedValue(new Error('offline'));
    await render('Аня');
    expect(el.textContent).toBe('');

    await render('Аня', { searchSignal: 1 });
    expect(el.textContent).toContain('Не удалось прочитать главы');
  });
});
