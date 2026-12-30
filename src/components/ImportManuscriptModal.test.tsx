// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ImportManuscriptModal } from './ImportManuscriptModal';
import { planLimits } from '../lib/profiles';
import type { useManuscriptImport } from '../lib/useManuscriptImport';

type MockImp = ReturnType<typeof useManuscriptImport>;

vi.mock('../lib/supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));

let mockImpState: Partial<MockImp> = {};

vi.mock('../lib/useManuscriptImport', () => ({
  useManuscriptImport: () => mockImpState,
}));

let root: Root | null = null;
function mount(props?: { isOpen?: boolean; onClose?: () => void; initialFile?: File }): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  act(() => {
    root!.render(
      createElement(ImportManuscriptModal, {
        isOpen: props?.isOpen ?? true,
        onClose: props?.onClose ?? vi.fn(),
        userId: 'test-user-id',
        limits: planLimits(true),
        cover: '#1a1a22',
        onNeedUpgrade: vi.fn(),
        initialFile: props?.initialFile,
      }),
    );
  });
  return el;
}

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('ImportManuscriptModal', () => {
  beforeEach(() => {
    mockImpState = {
      state: { kind: 'idle' },
      title: '',
      setTitle: vi.fn(),
      chapters: [],
      error: null,
      clearError: vi.fn(),
      loadFile: vi.fn(),
      setMode: vi.fn(),
      joinWithPrevious: vi.fn(),
      unjoin: vi.fn(),
      mergeWithPrevious: vi.fn(),
      splitChapterAtParagraph: vi.fn(),
      splitChapterAtOffset: vi.fn(),
      create: vi.fn(),
      reset: vi.fn(),
    };
  });

  it('рукопись, выбранная до входа, читается сразу при открытии', () => {
    const initialFile = new File(['x'], 'Роман.docx');
    mount({ isOpen: true, initialFile });
    expect(mockImpState.loadFile).toHaveBeenCalledExactlyOnceWith(initialFile);
  });

  it('не рендерит ничего, когда isOpen = false', () => {
    const el = mount({ isOpen: false });
    expect(el.innerHTML).toBe('');
  });

  it('рендерит диалог импорта рукописи с корректными a11y атрибутами', () => {
    const el = mount({ isOpen: true });
    const dialog = el.querySelector('[role="dialog"]')!;
    expect(dialog).toBeTruthy();
    expect(dialog.getAttribute('aria-label')).toBe('Импорт рукописи');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
  });

  it('в режиме предпросмотра отображает список глав с кнопками склейки и разрезки', () => {
    const mergeWithPrevious = vi.fn();
    const splitChapterAtParagraph = vi.fn();

    mockImpState = {
      ...mockImpState,
      state: {
        kind: 'preview',
        parsed: {
          format: 'docx',
          title: 'Книга',
          author: 'Автор',
          units: [],
          images: new Map(),
          notices: [],
        },
        options: [
          { mode: 'headings', count: 2, available: true },
          { mode: 'pattern', count: 2, available: true },
          { mode: 'single', count: 1, available: true },
        ],
        mode: 'headings',
        joins: [],
      },
      title: 'Книга',
      chapters: [
        {
          title: 'Глава 1',
          html: '<p>Первый абзац первой главы.</p><p>Второй абзац первой главы.</p>',
          words: 8,
        },
        {
          title: 'Глава 2',
          html: '<p>Первый абзац второй главы.</p><p>Второй абзац второй главы.</p>',
          words: 8,
        },
      ],
      mergeWithPrevious,
      splitChapterAtParagraph,
    };

    const el = mount({ isOpen: true });

    // Первая глава: нет кнопки «Объединить с предыдущей», но есть «Разрезать…»
    const splitBtns = el.querySelectorAll<HTMLButtonElement>('button[title="Разрезать главу"]');
    expect(splitBtns).toHaveLength(2);
    expect(splitBtns[0].getAttribute('aria-expanded')).toBe('false');
    expect(splitBtns[0].getAttribute('aria-controls')).toBe('import-split-panel-0');

    // Вторая глава: есть кнопка «↑ Объединить с предыдущей»
    const mergeBtn = el.querySelector<HTMLButtonElement>(
      'button[aria-label="Объединить главу «Глава 2» с предыдущей"]',
    );
    expect(mergeBtn).toBeTruthy();

    // Клик по «↑ Объединить с предыдущей» вызывает mergeWithPrevious(1)
    act(() => {
      mergeBtn!.click();
    });
    expect(mergeWithPrevious).toHaveBeenCalledWith(1);

    // Клик по «Разрезать…» первой главы раскрывает панель разрезки с привязанным id
    act(() => {
      splitBtns[0].click();
    });
    expect(splitBtns[0].getAttribute('aria-expanded')).toBe('true');
    expect(splitBtns[0].textContent).toBe('Свернуть');

    const panel = el.querySelector('#import-split-panel-0');
    expect(panel).toBeTruthy();

    // Панель разрезки отображает кнопку «✂ Разрезать здесь» с целевой главой в label
    const cutBtn = el.querySelector<HTMLButtonElement>(
      'button[aria-label="Разрезать главу «Глава 1» перед абзацем 2"]',
    );
    expect(cutBtn).toBeTruthy();

    // Клик по «✂ Разрезать здесь» вызывает splitChapterAtParagraph(0, 1)
    act(() => {
      cutBtn!.click();
    });
    expect(splitChapterAtParagraph).toHaveBeenCalledWith(0, 1);
  });

  it('отображает кнопку «Сбросить правки», когда применены ручные модификации, и вызывает resetSplits', () => {
    const resetSplits = vi.fn();
    mockImpState = {
      ...mockImpState,
      state: {
        kind: 'preview',
        parsed: {
          format: 'docx',
          title: 'Книга',
          author: '',
          units: [],
          images: new Map(),
          notices: [],
        },
        options: [{ mode: 'headings', count: 2, available: true }],
        mode: 'headings',
        joins: [],
      },
      title: 'Книга',
      chapters: [
        { title: 'Глава 1', html: '<p>Текст</p>', words: 1 },
      ],
      isCustomized: true,
      resetSplits,
    };

    const el = mount({ isOpen: true });
    const resetBtn = el.querySelector<HTMLButtonElement>('button[title="Вернуть исходную разбивку файла"]');
    expect(resetBtn).toBeTruthy();
    expect(resetBtn?.textContent).toBe('Сбросить правки');

    act(() => {
      resetBtn!.click();
    });
    expect(resetSplits).toHaveBeenCalledTimes(1);
  });

  it('о слишком длинной главе предупреждает до создания книги, об обычной молчит (T-50)', () => {
    const preview = (words: number) => {
      mockImpState = {
        ...mockImpState,
        state: {
          kind: 'preview', mode: 'single', joins: [],
          parsed: { format: 'txt', title: 'Роман', author: null, units: [], images: new Map(), notices: [] },
          options: [{ mode: 'single', count: 1, available: true }],
        },
        chapters: [{ title: 'Глава 1', html: '<p>Текст</p>', words }],
      } as typeof mockImpState;
      const text = mount().textContent ?? '';
      act(() => root?.unmount());
      document.body.innerHTML = '';
      return text;
    };
    expect(preview(160_000)).toMatch(/Одна глава длиннее 15\s000 слов/);
    expect(preview(15_000)).not.toContain('длиннее');
  });

  it('поддерживает разрезку главы из одного абзаца пополам', () => {
    const splitChapterAtOffset = vi.fn();

    mockImpState = {
      ...mockImpState,
      state: {
        kind: 'preview',
        parsed: {
          format: 'docx',
          title: 'Книга',
          author: '',
          units: [],
          images: new Map(),
          notices: [],
        },
        options: [{ mode: 'single', count: 1, available: true }],
        mode: 'single',
        joins: [],
      },
      title: 'Книга',
      chapters: [
        {
          title: 'Длинная глава',
          html: '<p>Сплошной длинный текст без деления на абзацы внутри главы.</p>',
          words: 9,
        },
      ],
      splitChapterAtOffset,
    };

    const el = mount({ isOpen: true });
    const splitBtn = el.querySelector<HTMLButtonElement>('button[title="Разрезать главу"]')!;

    act(() => {
      splitBtn.click();
    });

    const halfCutBtn = el.querySelector<HTMLButtonElement>(
      'button[aria-label="Разрезать главу «Длинная глава» пополам"]',
    );
    expect(halfCutBtn).toBeTruthy();

    act(() => {
      halfCutBtn!.click();
    });
    expect(splitChapterAtOffset).toHaveBeenCalled();
  });

  describe('закрытие окна', () => {
    const preview = (over: Partial<MockImp>) => {
      mockImpState = {
        ...mockImpState,
        state: {
          kind: 'preview',
          parsed: { format: 'docx', title: 'Книга', author: '', units: [], images: new Map(), notices: [] },
          options: [{ mode: 'headings', count: 1, available: true }],
          mode: 'headings',
          joins: [],
        },
        title: 'Книга',
        chapters: [{ title: 'Глава 1', html: '<p>Текст</p>', words: 1 }],
        isCustomized: false,
        ...over,
      };
    };
    const pressEscape = () => act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    const button = (el: HTMLElement, within: string, text: string) =>
      [...el.querySelectorAll<HTMLButtonElement>(`${within} button`)].find((b) => b.textContent === text)!;

    it.each<[string, Partial<MockImp>]>([
      ['главы разрезаны вручную', { isCustomized: true }],
      ['изменено название', { title: 'Другое название' }],
    ])('%s: Esc спрашивает, прежде чем выбросить работу', async (_, over) => {
      preview(over);
      const onClose = vi.fn();
      const el = mount({ onClose });

      pressEscape();
      expect(onClose).not.toHaveBeenCalled();
      expect(mockImpState.reset).not.toHaveBeenCalled();
      expect(el.querySelector('[role="alertdialog"]')?.textContent).toContain('Закрыть импорт?');

      await act(async () => button(el, '[role="alertdialog"]', 'Закрыть').click());
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(mockImpState.reset).toHaveBeenCalledTimes(1);
    });

    it('без правок Esc закрывает сразу, а «Отмена» не спрашивает и с правками', () => {
      preview({});
      const onClose = vi.fn();
      mount({ onClose });
      pressEscape();
      expect(onClose).toHaveBeenCalledTimes(1);

      act(() => root?.unmount());
      preview({ isCustomized: true });
      const el = mount({ onClose });
      act(() => button(el, '[role="dialog"]', 'Отмена').click());
      expect(onClose).toHaveBeenCalledTimes(2);
    });
  });
});

describe('Импорт с клавиатуры: фокус остаётся у той же главы (B-70)', () => {
  const chapter = (title: string) => ({ title, html: '<p>Первый абзац.</p><p>Второй абзац.</p>', words: 4 });
  const preview = (chapters: MockImp['chapters'], kind: 'preview' | 'creating' = 'preview') => ({
    ...mockImpState, chapters, title: 'Книга', isCustomized: true, create: vi.fn(), reset: vi.fn(), setTitle: vi.fn(), setMode: vi.fn(), clearError: vi.fn(), error: null,
    state: {
      kind, mode: 'headings', joins: [],
      parsed: { format: 'docx', title: 'Книга', author: '', units: [], images: new Map(), notices: [] },
      options: [{ mode: 'headings', count: 3, available: true }, { mode: 'single', count: 1, available: true }],
    },
  }) as unknown as Partial<MockImp>;
  const onClose = vi.fn();
  const render = () => act(() => root!.render(createElement(ImportManuscriptModal, {
    isOpen: true, onClose, userId: 'u', limits: planLimits(true), cover: '#1a1a22', onNeedUpgrade: vi.fn(),
  })));
  const focused = () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent;
  const press = (name: string, after: Partial<MockImp>) => {
    const button = [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name)!;
    act(() => { button.focus(); button.click(); mockImpState = after; });
    render();
  };
  const [a, b, c] = ['Один', 'Два', 'Три'].map(chapter);

  it('склейка — на главе, в которую склеили; разрезка — на второй части; сброс — на выбранной разбивке', () => {
    const act3 = { mergeWithPrevious: vi.fn(), splitChapterAtParagraph: vi.fn(), resetSplits: vi.fn() };
    mockImpState = { ...preview([a, b, c]), ...act3 };
    mount();
    press('Объединить главу «Три» с предыдущей', { ...preview([a, b]), ...act3 });
    expect(focused()).toBe('Объединить главу «Два» с предыдущей');

    act(() => { document.querySelector<HTMLElement>('[aria-label="Разрезать главу «Один»"]')!.click(); });
    press('Разрезать главу «Один» перед абзацем 2', { ...preview([a, chapter('Один (2)'), b]), ...act3 });
    expect(focused()).toBe('Объединить главу «Один (2)» с предыдущей');

    press('Сбросить правки', { ...preview([a, b, c]), ...act3, isCustomized: false });
    expect(document.activeElement?.getAttribute('aria-checked')).toBe('true');
  });

  it('книга не создалась: фокус снова на «Создать книгу»', async () => {
    const frame = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    mockImpState = preview([a]);
    mount();
    await frame();
    press('Создать книгу', preview([a], 'creating'));
    await frame();
    expect(document.activeElement?.getAttribute('role')).toBe('dialog');
    mockImpState = preview([a]);
    render();
    await frame();
    expect(focused()).toBe('Создать книгу');
  });
});
