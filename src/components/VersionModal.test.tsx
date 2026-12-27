// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { QUERY_KEYS } from '../lib/queries';
import type { ChapterMeta } from '../lib/chapters';
import type { ChapterVersionMeta } from '../lib/versions';
import type { RestoreHold } from '../lib/useChapterAutosave';

const getVersionContentMock = vi.fn<(id: string) => Promise<string>>();
const createVersionMock = vi.fn();
const updateChapterMock = vi.fn();
const getChapterStateMock = vi.fn();

vi.mock('../lib/versions', () => ({
  getVersionContent: (id: string) => getVersionContentMock(id),
  createVersion: (...args: unknown[]) => createVersionMock(...args),
}));

vi.mock('../lib/chapters', async (orig) => ({
  ...(await orig<typeof import('../lib/chapters')>()),
  updateChapter: (...args: unknown[]) => updateChapterMock(...args),
  getChapterState: (...args: unknown[]) => getChapterStateMock(...args),
}));

vi.mock('./ConfirmDialog', () => ({
  ConfirmDialog: ({ open, message, onConfirm }: { open: boolean; message: string; onConfirm: () => void }) =>
    open ? <button data-testid="confirm-restore" data-message={message} onClick={onConfirm}>Подтвердить</button> : null,
}));

import { VersionModal } from './VersionModal';

const version = (id: string, wordCount: number): ChapterVersionMeta => ({
  id,
  chapter_id: 'c1',
  user_id: 'u1',
  word_count: wordCount,
  label: `Версия ${id}`,
  trigger: 'manual',
  created_at: '2026-06-15T10:00:00Z',
});

const chapterMeta: ChapterMeta = {
  id: 'c1',
  book_id: 'b1',
  user_id: 'u1',
  title: 'Глава 1',
  position: 0,
  synopsis: '',
  words: 10,
  status: 'draft',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-06-15T09:00:00Z',
};

describe('VersionModal restore', () => {
  let root: Root;
  let container: HTMLDivElement;
  let qc: QueryClient;

  beforeEach(() => {
    getVersionContentMock.mockReset();
    createVersionMock.mockReset().mockResolvedValue(undefined);
    updateChapterMock.mockReset();
    getChapterStateMock.mockReset().mockResolvedValue({ content: '<p>Текущий текст главы</p>', updated_at: 'srv-1' });
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(QUERY_KEYS.chapters('b1'), [chapterMeta]);
    qc.setQueryData(QUERY_KEYS.chapterContent('c1'), { id: 'c1', content: '<p>Текущий текст главы</p>' });
    qc.setQueryData(QUERY_KEYS.book('b1'), { id: 'b1', words: 10 });
    qc.setQueryData(QUERY_KEYS.books('u1'), [{ id: 'b1', words: 10 }]);
    qc.setQueryData(QUERY_KEYS.writingSnapshots('b1'), []);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    qc.clear();
  });

  it('откат версии вызывает onBeforeRestore, onRebase(id, updatedAt, words) и синхронизирует кэши без повторной блокировки кнопки', async () => {
    const onBeforeRestore = vi.fn().mockResolvedValue(undefined);
    const onRebase = vi.fn();
    const onClose = vi.fn();
    const onRestored = vi.fn();

    getVersionContentMock
      .mockResolvedValueOnce('<p>Один два три че­тыре пять</p>')
      .mockResolvedValueOnce('<p>Один два</p>');
    updateChapterMock
      .mockResolvedValueOnce({ ...chapterMeta, content: '<p>Один два три четыре пять</p>', words: 5, updated_at: '2026-06-15T11:00:00Z' })
      .mockResolvedValueOnce({ ...chapterMeta, content: '<p>Один два</p>', words: 2, updated_at: '2026-06-15T12:00:00Z' });

    const renderWith = (open: boolean, v: ChapterVersionMeta | null) => {
      act(() => {
        root.render(
          <QueryClientProvider client={qc}>
            <VersionModal
              open={open}
              version={v}
              chapterId="c1"
              bookId="b1"
              userId="u1"
              currentContent="<p>Текущий текст главы</p>"
              onBeforeRestore={onBeforeRestore}
              onRebase={onRebase}
              onClose={onClose}
              onRestored={onRestored}
            />
          </QueryClientProvider>,
        );
      });
    };

    renderWith(true, version('v1', 5));
    await act(async () => { await Promise.resolve(); });

    const restoreBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Восстановить') as HTMLButtonElement;
    expect(restoreBtn).toBeDefined();
    expect(restoreBtn.disabled).toBe(false);

    act(() => { restoreBtn.click(); });
    const confirmBtn = container.querySelector('[data-testid="confirm-restore"]') as HTMLButtonElement;
    // B-18: перед восстановлением делается копия, диалог не должен говорить обратное.
    expect(confirmBtn.dataset.message).toContain('сохранится в «Версиях»');
    await act(async () => { confirmBtn.click(); await Promise.resolve(); });

    expect(onBeforeRestore).toHaveBeenCalledTimes(1);
    expect(createVersionMock).toHaveBeenCalledWith('c1', 'u1', '<p>Текущий текст главы</p>', 3, 'manual');
    expect(updateChapterMock).toHaveBeenCalledWith('c1', { content: '<p>Один два три четыре пять</p>', words: 5 }, 'srv-1');
    expect(onRebase).toHaveBeenCalledWith('c1', '2026-06-15T11:00:00Z', 5);
    expect(onRestored).toHaveBeenCalledWith('<p>Один два три четыре пять</p>', false);
    expect(qc.getQueryData(QUERY_KEYS.chapterContent('c1'))).toEqual({ id: 'c1', content: '<p>Один два три четыре пять</p>' });
    expect(qc.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters('b1'))?.[0].words).toBe(5);
    expect(qc.getQueryState(QUERY_KEYS.book('b1'))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(QUERY_KEYS.books('u1'))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(QUERY_KEYS.writingSnapshots('b1'))?.isInvalidated).toBe(true);

    // Повторное открытие модалки (смонтирована постоянно в VersionsPanel) — кнопка не должна залипать в disabled
    renderWith(false, null);
    renderWith(true, version('v2', 2));
    await act(async () => { await Promise.resolve(); });

    const restoreBtn2 = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Восстановить') as HTMLButtonElement;
    expect(restoreBtn2.disabled).toBe(false);

    act(() => { restoreBtn2.click(); });
    const confirmBtn2 = container.querySelector('[data-testid="confirm-restore"]') as HTMLButtonElement;
    await act(async () => { confirmBtn2.click(); await Promise.resolve(); });

    expect(onRebase).toHaveBeenLastCalledWith('c1', '2026-06-15T12:00:00Z', 2);
  });

  // B-48: закрыть окно, пока идёт запись, значит открыть редактор — набранное там перетёрлось бы ответом.
  const show = async () => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={qc}>
          <VersionModal open version={version('v1', 0)} chapterId="c1" bookId="b1" userId="u1" currentContent="<p>Текст</p>" onClose={() => {}} onRestored={() => {}} />
        </QueryClientProvider>,
      );
    });
    return (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === text);
  };

  it('версия не загрузилась: «Повторить» загружает её, не закрывая окно', async () => {
    getVersionContentMock
      .mockRejectedValueOnce({ code: '57014', message: 'canceling statement due to statement timeout' })
      .mockResolvedValueOnce('<p>Прежний текст</p>');
    const button = await show();
    expect(document.querySelector('[role="alert"]')!.textContent).toContain('Сервер не успел ответить');
    expect(button('Восстановить')!.disabled).toBe(true);
    await act(async () => button('Повторить')!.click());
    expect(document.body.textContent).toContain('Прежний текст');
    expect(button('Повторить')).toBeUndefined();
    expect(button('Восстановить')!.disabled).toBe(false);
  });

  it.each(['', '<p></p>'])('пустая версия (%j) так и подписана', async (content) => {
    getVersionContentMock.mockResolvedValueOnce(content);
    await show();
    expect(document.body.textContent).toContain('В этой версии нет текста.');
  });

  it('пока версия записывается, окно не закрывается ни Esc, ни крестиком, ни «Отменой»', async () => {
    const onClose = vi.fn();
    let finish!: (row: unknown) => void;
    getVersionContentMock.mockResolvedValue('<p>Один два</p>');
    updateChapterMock.mockReturnValue(new Promise((resolve) => { finish = resolve; }));

    act(() => {
      root.render(
        <QueryClientProvider client={qc}>
          <VersionModal
            open version={version('v1', 2)} chapterId="c1" bookId="b1" userId="u1"
            currentContent="<p>Текущий текст главы</p>" onClose={onClose} onRestored={vi.fn()}
          />
        </QueryClientProvider>,
      );
    });
    await act(async () => { await Promise.resolve(); });
    const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;

    act(() => { button('Восстановить').click(); });
    await act(async () => { (container.querySelector('[data-testid="confirm-restore"]') as HTMLButtonElement).click(); await Promise.resolve(); });
    expect(updateChapterMock).toHaveBeenCalledTimes(1);

    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    act(() => { (container.querySelector('[aria-label="Закрыть"]') as HTMLButtonElement).click(); });
    act(() => { button('Отмена').click(); });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { finish({ ...chapterMeta, content: '<p>Один два</p>', words: 2, updated_at: '2026-06-15T11:00:00Z' }); await Promise.resolve(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('VersionModal: направление разницы в словах', () => {
  it('говорит, что в версии меньше или больше, чем сейчас', async () => {
    getVersionContentMock.mockResolvedValue('<p>Один</p>');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <VersionModal open version={version('v1', 1)} chapterId="c1" bookId="b1" userId="u1"
            currentContent="<p>Один два три четыре</p>" onClose={() => {}} onRestored={() => {}} />
        </QueryClientProvider>,
      );
    });
    expect(container.textContent).toContain('на 3 сл. меньше, чем сейчас');
    act(() => root.unmount());
    container.remove();
  });
});

describe('VersionModal: сравнение подписано (B-55)', () => {
  it('убранное и новое названы «В копии» и «Сейчас», а не читаются слитно', async () => {
    getVersionContentMock.mockResolvedValue('<p>Корабль A13 причалил</p>');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <VersionModal open version={version('v1', 3)} chapterId="c1" bookId="b1" userId="u1"
            currentContent="<p>Корабль C13 причалил</p>" onClose={() => {}} onRestored={() => {}} />
        </QueryClientProvider>,
      );
    });
    const toggle = Array.from(container.querySelectorAll('button')).find((b) => b.textContent!.startsWith('Изменения'))!;
    act(() => toggle.click());
    expect(container.querySelector('del')!.textContent).toBe('В копии: A13 ');
    expect(container.querySelector('mark')!.textContent).toBe('Сейчас: C13 ');
    expect(container.textContent).toContain('Зачёркнуто — было в копии, подсвечено — стоит сейчас');
    act(() => root.unmount());
    container.remove();
  });
});

// B-56: если слова те же, а отличается оформление, об этом сказано прямо, и откат предупреждает о виде текста.
describe('VersionModal: различается только оформление (B-56)', () => {
  async function show(snapshot: string, current: string) {
    getVersionContentMock.mockResolvedValue(snapshot);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <VersionModal open version={version('v1', 2)} chapterId="c1" bookId="b1" userId="u1"
            currentContent={current} onClose={() => {}} onRestored={() => {}} />
        </QueryClientProvider>,
      );
    });
    const toggle = Array.from(container.querySelectorAll('button')).find((b) => /Изменения|Показать изменения|Оформление/.test(b.textContent!))!;
    act(() => toggle.click());
    return { container, done: () => { act(() => root.unmount()); container.remove(); } };
  }

  it('при тех же словах и другом оформлении не пишет «текст не менялся»', async () => {
    const { container, done } = await show('<p>Один два</p>', '<h2>Один два</h2>');
    expect(container.textContent).not.toContain('текст не менялся');
    expect(container.textContent).toContain('различается только оформление');
    expect(container.textContent).toContain('изменит вид');
    done();
  });

  it('подтверждение отката предупреждает о виде абзацев', async () => {
    const { container, done } = await show('<p>Один два</p>', '<p><strong>Один</strong> два</p>');
    const restore = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Восстановить')!;
    act(() => restore.click());
    expect(document.querySelector('[data-testid="confirm-restore"]')!.getAttribute('data-message')).toContain('вид текста');
    done();
  });

  it('совпадающая разметка по-прежнему «текст не менялся», без предупреждения об оформлении', async () => {
    const { container, done } = await show('<p>Один два</p>', '<p>Один два</p>');
    expect(container.textContent).toContain('текст не менялся');
    expect(container.textContent).not.toContain('оформление');
    done();
  });
});

// T-39: наблюдения по сравнению версий и быстрому переключению (склейка, блоки, inline-теги, сброс состояния).
describe('VersionModal: границы блоков, inline-разметка и переключение версий (T-39)', () => {
  async function openDiff(snapshot: string, current: string) {
    getVersionContentMock.mockResolvedValueOnce(snapshot);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <VersionModal open version={version('v1', 3)} chapterId="c1" bookId="b1" userId="u1"
            currentContent={current} onClose={() => {}} onRestored={() => {}} />
        </QueryClientProvider>,
      );
    });
    const toggle = Array.from(container.querySelectorAll('button')).find((b) => /Изменения|Показать изменения/.test(b.textContent!))!;
    act(() => toggle.click());
    const paras = Array.from(container.querySelectorAll('.dialog__body p')).slice(1);
    return { container, paras, done: () => { act(() => root.unmount()); container.remove(); } };
  }

  it('не склеивает заголовок и следующий абзац в один блок', async () => {
    const { paras, done } = await openDiff(
      '<h2>Первая строка.</h2><p>За окном темно.</p>',
      '<h2>Первая строка.</h2><p>За окном светло.</p>',
    );
    expect(paras).toHaveLength(2);
    expect(paras[0].textContent).toBe('Первая строка.');
    expect(paras[1].textContent).not.toContain('Первая строка.');
    done();
  });

  it('не склеивает пункты списка в один абзац', async () => {
    const { paras, done } = await openDiff(
      '<ul><li>Первая строка.</li><li>За окном темно.</li></ul>',
      '<ul><li>Первая строка.</li><li>За окном светло.</li></ul>',
    );
    expect(paras).toHaveLength(2);
    expect(paras[0].textContent).toBe('Первая строка.');
    done();
  });

  it('inline-теги вокруг пунктуации, сущности HTML и мягкие переносы не дают ложных расхождений', async () => {
    const { container, done } = await openDiff(
      '<p>Первая <strong>стро\u00ADка</strong>. &laquo;Привет&raquo; &mdash; м<sup>2</sup></p>',
      '<p>Первая строка. «Привет» — м2</p>',
    );
    expect(container.textContent).toContain('различается только оформление');
    expect(container.querySelector('del')).toBeNull();
    expect(container.querySelector('mark')).toBeNull();
    done();
  });

  it('на границе форматированного абзаца и пустой строки новый абзац идёт отдельным блоком без склейки «строка.За»', async () => {
    const { paras, done } = await openDiff(
      '<p><strong>Первая строка.</strong></p><p></p>',
      '<p><strong>Первая строка.</strong></p><p></p><p>За окном темно.</p>',
    );
    expect(paras).toHaveLength(2);
    expect(paras[0].textContent).toBe('Первая строка.');
    expect(paras[1].textContent).toBe('Сейчас: За окном темно.');
    done();
  });

  it('не склеивает вложенные списки, таблицы и смешанные цитаты/блоки', async () => {
    const nested = await openDiff(
      '<ul><li>Первая строка.<ul><li>За окном темно.</li></ul></li></ul>',
      '<ul><li>Первая строка.<ul><li>За окном светло.</li></ul></li></ul>',
    );
    expect(nested.paras).toHaveLength(2);
    expect(nested.paras[0].textContent).toBe('Первая строка.');
    expect(nested.paras[1].textContent).not.toContain('Первая строка.');
    nested.done();

    const table = await openDiff(
      '<table><tr><td>Первая строка.</td><td>За окном темно.</td></tr></table>',
      '<table><tr><td>Первая строка.</td><td>За окном светло.</td></tr></table>',
    );
    expect(table.paras[0].textContent).not.toContain('строка.За');
    table.done();

    const quote = await openDiff(
      '<blockquote>Первая строка.<p>За окном темно.</p></blockquote>',
      '<blockquote>Первая строка.<p>За окном светло.</p></blockquote>',
    );
    expect(quote.paras).toHaveLength(2);
    expect(quote.paras[0].textContent).toBe('Первая строка.');
    quote.done();

    const brAttr = await openDiff(
      '<p>Первая строка.<br class="ProseMirror-trailingBreak">За окном темно.</p>',
      '<p>Первая строка.<br class="ProseMirror-trailingBreak">За окном светло.</p>',
    );
    expect(brAttr.paras).toHaveLength(2);
    expect(brAttr.paras[0].textContent).toBe('Первая строка.');
    expect(brAttr.paras[1].textContent).not.toContain('строка.За');
    brAttr.done();

    const hrAttr = await openDiff(
      '<p>Первая строка.<hr class="scene-break">За окном темно.</p>',
      '<p>Первая строка.<hr class="scene-break">За окном светло.</p>',
    );
    expect(hrAttr.paras).toHaveLength(2);
    expect(hrAttr.paras[0].textContent).toBe('Первая строка.');
    expect(hrAttr.paras[1].textContent).not.toContain('строка.За');
    hrAttr.done();
  });

  it('переключение на другую версию сбрасывает режим сравнения и игнорирует запоздалый ответ прежней', async () => {
    let resolveA!: (html: string) => void;
    let resolveB!: (html: string) => void;
    let resolveC!: (html: string) => void;
    getVersionContentMock
      .mockReturnValueOnce(new Promise((r) => { resolveA = r; }))
      .mockReturnValueOnce(new Promise((r) => { resolveB = r; }))
      .mockReturnValueOnce(new Promise((r) => { resolveC = r; }));

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const qc = new QueryClient();
    const render = (open: boolean, v: ChapterVersionMeta | null) => {
      act(() => {
        root.render(
          <QueryClientProvider client={qc}>
            <VersionModal open={open} version={v} chapterId="c1" bookId="b1" userId="u1"
              currentContent="<p>Текущий</p>" onClose={() => {}} onRestored={() => {}} />
          </QueryClientProvider>,
        );
      });
    };

    render(true, version('vA', 2));
    await act(async () => { resolveA('<p>Текст версии A</p>'); await Promise.resolve(); });
    const diffBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent!.startsWith('Изменения'))!;
    act(() => diffBtn.click());
    expect(container.textContent).toContain('Показать версию');

    // Быстрое переключение B → C: B ещё грузится, C приходит первым, затем запоздалый B не перетирает C.
    render(true, version('vB', 2));
    render(true, version('vC', 2));
    await act(async () => { resolveC('<p>Текст версии C</p>'); await Promise.resolve(); });
    await act(async () => { resolveB('<p>Текст версии B</p>'); await Promise.resolve(); });
    expect(container.textContent).toContain('Текст версии C');
    expect(container.textContent).not.toContain('Текст версии B');
    expect(container.textContent).not.toContain('Показать версию');

    act(() => root.unmount());
    container.remove();
  });

  it('быстрое закрытие и повторное открытие диалога во время exit-анимации возвращает pointer-events: auto', async () => {
    getVersionContentMock.mockResolvedValue('<p>Текст</p>');
    const onClose = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const qc = new QueryClient();

    const render = (open: boolean) => {
      act(() => {
        root.render(
          <QueryClientProvider client={qc}>
            <VersionModal open={open} version={open ? version('v1', 1) : null} chapterId="c1" bookId="b1" userId="u1"
              currentContent="<p>Текст</p>" onClose={onClose} onRestored={() => {}} />
          </QueryClientProvider>,
        );
      });
    };

    render(true);
    await act(async () => { await Promise.resolve(); });
    const scrim = container.querySelector('.dialog-scrim') as HTMLElement;
    expect(scrim).not.toBeNull();

    // Закрываем диалог: пока AnimatePresence проигрывает exit, подложка ещё в DOM и не должна перехватывать клики.
    render(false);
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(scrim.style.pointerEvents).toBe('none');
    act(() => { scrim.click(); });
    expect(onClose).not.toHaveBeenCalled();

    // Повторно открываем до завершения 150 мс exit-анимации: подложка не должна остаться с pointer-events: none.
    render(true);
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    const reopenedScrim = container.querySelector('.dialog-scrim') as HTMLElement;
    expect(reopenedScrim).not.toBeNull();
    expect(reopenedScrim.style.pointerEvents).not.toBe('none');

    act(() => root.unmount());
    container.remove();
  });
});

describe('VersionModal: откат не теряет чужой и неотправленный текст', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    getVersionContentMock.mockReset().mockResolvedValue('<p>Из версии</p>');
    createVersionMock.mockReset().mockResolvedValue(undefined);
    updateChapterMock.mockReset().mockResolvedValue({ ...chapterMeta, content: '<p>Из версии</p>', words: 2, updated_at: 'srv-3' });
    getChapterStateMock.mockReset().mockResolvedValue({ content: '<p>Текущий</p>', updated_at: 'srv-1' });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function restore(props: { onBeforeRestore?: () => Promise<RestoreHold | void>; onRestored?: (c: string, kept: boolean) => void } = {}) {
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <VersionModal open version={version('v1', 2)} chapterId="c1" bookId="b1" userId="u1"
            currentContent="<p>Текущий</p>" onBeforeRestore={props.onBeforeRestore}
            onClose={() => {}} onRestored={props.onRestored ?? (() => {})} />
        </QueryClientProvider>,
      );
    });
    const button = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Восстановить')!;
    act(() => button.click());
    await act(async () => {
      (container.querySelector('[data-testid="confirm-restore"]') as HTMLButtonElement).click();
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it('текст, записанный тем временем в другом месте, сохраняется версией, а запись идёт по его updated_at', async () => {
    getChapterStateMock.mockResolvedValue({ content: '<p>Абзац соавтора</p>', updated_at: 'srv-2' });
    const onRestored = vi.fn();
    await restore({ onRestored });
    expect(createVersionMock).toHaveBeenCalledWith(
      'c1', 'u1', '<p>Абзац соавтора</p>', 2, 'manual', expect.stringMatching(/^Из другого окна · \d\d:\d\d$/),
    );
    expect(updateChapterMock).toHaveBeenCalledWith('c1', { content: '<p>Из версии</p>', words: 2 }, 'srv-2');
    expect(onRestored).toHaveBeenCalledWith('<p>Из версии</p>', true);
  });

  it('свой же прежний текст на сервере вторую копию не плодит', async () => {
    getChapterStateMock.mockResolvedValue({ content: '<p>Уже отправленное</p>', updated_at: 'srv-2' });
    await restore({ onBeforeRestore: async () => ({ seen: ['<p>Уже отправленное</p>'], resume: () => {} }) });
    expect(createVersionMock).toHaveBeenCalledTimes(1);
    expect(updateChapterMock).toHaveBeenCalledTimes(1);
  });

  it('копия прежнего текста не сохранилась — редактор и очередь не трогаются', async () => {
    createVersionMock.mockRejectedValue(new Error('нет связи'));
    const onBeforeRestore = vi.fn(async () => {});
    await restore({ onBeforeRestore });
    expect(onBeforeRestore).not.toHaveBeenCalled();
    expect(updateChapterMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain('нет связи');
  });

  it('запись версии не прошла — неотправленный текст возвращается в очередь', async () => {
    updateChapterMock.mockRejectedValue(new Error('нет связи'));
    const resume = vi.fn();
    await restore({ onBeforeRestore: async () => ({ seen: [], resume }) });
    expect(resume).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('нет связи');
  });

  it('главу тем временем удалили — ничего не пишется, набранное возвращается в очередь', async () => {
    getChapterStateMock.mockResolvedValue(null);
    const resume = vi.fn();
    await restore({ onBeforeRestore: async () => ({ seen: [], resume }) });
    expect(updateChapterMock).not.toHaveBeenCalled();
    expect(resume).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Главу удалили');
  });
});
