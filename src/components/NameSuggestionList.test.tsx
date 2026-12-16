// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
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
let queryClient: QueryClient;
const onAdd = vi.fn();

beforeEach(() => {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  onAdd.mockClear();
  db.listMatchableCharacters.mockReset().mockResolvedValue([]);
  db.loadChapterTexts.mockReset().mockResolvedValue(['Он ждал Аню. Позвал Аню. Ани нет.']);
});

afterEach(() => {
  act(() => root.unmount());
  queryClient.clear();
  el.remove();
});

const render = async (name: string, { searchSignal = 0, aliases = [] as string[], id = 'c' } = {}) => {
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <NameSuggestionList key={id} character={{ id, name, aliases }} bookId="book" searchSignal={searchSignal} onAdd={onAdd} />
      </QueryClientProvider>,
    );
  });
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};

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

  it('повторное открытие карточки не делает второй запрос loadChapterTexts', async () => {
    db.loadChapterTexts.mockResolvedValue(['Он ждал Аню. Позвал Ивана.']);

    await render('Аня', { id: 'c1' });
    expect(db.loadChapterTexts).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain('Он ждал Аню');

    act(() => root.unmount());
    root = createRoot(el);

    await render('Аня', { id: 'c1' });
    await render('Иван', { id: 'c2' });
    expect(db.loadChapterTexts).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain('Позвал Ивана');
  });

  it('после сетевой ошибки повторный клик «найти в тексте» показывает «Поиск…» и подтягивает формы при восстановлении сети', async () => {
    db.loadChapterTexts.mockRejectedValueOnce(new Error('offline'));
    await render('Аня');
    expect(el.textContent).toBe('');

    let resolveRetry!: (texts: string[]) => void;
    db.loadChapterTexts.mockImplementationOnce(
      () => new Promise<string[]>((resolve) => { resolveRetry = resolve; }),
    );

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <NameSuggestionList key="c" character={{ id: 'c', name: 'Аня', aliases: [] }} bookId="book" searchSignal={1} onAdd={onAdd} />
        </QueryClientProvider>,
      );
    });
    expect(el.textContent).toContain('Поиск…');
    expect(el.textContent).not.toContain('Не удалось прочитать главы');

    await act(async () => {
      resolveRetry(['Он ждал Аню.']);
      await new Promise((r) => setTimeout(r, 0));
    });
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    }
    expect(el.textContent).toContain('Он ждал Аню');
    expect(el.textContent).not.toContain('Поиск…');
  });

  it('смена персонажа отменяет предыдущий расчёт и не даёт ему перетереть актуальный результат', async () => {
    const suggestionsMod = await import('../lib/nameSuggestions');
    let releaseFirst!: () => void;
    let firstAborted = false;
    const realAsync = suggestionsMod.suggestNameFormsAsync;
    const spy = vi.spyOn(suggestionsMod, 'suggestNameFormsAsync').mockImplementationOnce(
      (_texts, _id, _chars, _opts, extra) =>
        new Promise((resolve) => {
          extra?.signal?.addEventListener('abort', () => { firstAborted = true; });
          releaseFirst = () => resolve([{ form: 'Устаревшая', count: 1, snippet: 'Устаревшая форма', selected: true }]);
        }),
    ).mockImplementation((...args) => realAsync(...args));

    try {
      db.loadChapterTexts.mockResolvedValue(['Он ждал Аню. Позвал Ивана.']);
      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <NameSuggestionList key="c1" character={{ id: 'c1', name: 'Аня', aliases: [] }} bookId="book" searchSignal={1} onAdd={onAdd} />
          </QueryClientProvider>,
        );
      });
      for (let i = 0; i < 2; i++) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 0));
        });
      }
      expect(el.textContent).toContain('Поиск…');

      await render('Иван', { id: 'c2', searchSignal: 0 });
      expect(firstAborted).toBe(true);

      await act(async () => {
        releaseFirst();
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(el.textContent).toContain('Позвал Ивана');
      expect(el.textContent).not.toContain('Устаревшая');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('NameSuggestionList: полный тёзка', () => {
  it('объясняет, что в тексте их не различить', async () => {
    db.listMatchableCharacters.mockResolvedValue([{ id: 'other', user_id: 'u', name: 'мира соколова', aliases: [] }]);
    db.loadChapterTexts.mockResolvedValue([]);
    await render('Мира Соколова');

    expect(el.textContent).toContain('Есть ещё один персонаж с именем «Мира Соколова»');
  });
});
