// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Sidebar } from './Sidebar';
import type { ChapterActions, ChapterMeta } from '../../lib/chapters';
import type { DraftScene, DraftSceneActions } from '../../lib/draftScenes';

vi.mock('../../lib/useFeatureFlag', () => ({
  useFeatureFlag: () => ({ enabled: false, loading: false }),
}));

vi.mock('../../lib/auth', async (orig) => ({
  ...(await orig<typeof import('../../lib/auth')>()),
  useAuth: () => ({ user: { id: 'owner' } }),
}));

vi.mock('./SidebarFoot', () => ({
  SidebarFoot: () => createElement('div', { 'data-testid': 'sidebar-foot' }),
}));

function makeChapter(id: string, position: number, title: string): ChapterMeta {
  return {
    id,
    book_id: 'book-1',
    user_id: 'user-1',
    title,
    position,
    synopsis: '',
    words: 150,
    status: 'draft',
    created_at: '2026-11-06T00:00:00Z',
    updated_at: '2026-11-06T00:00:00Z',
  };
}

function makeDraft(id: string, position: number, title: string, words = 42): DraftScene {
  return {
    id,
    book_id: 'book-1',
    user_id: 'user-1',
    title,
    content: '<p>Текст черновика</p>',
    words,
    position,
    created_at: '2026-11-06T00:00:00Z',
    updated_at: '2026-11-06T00:00:00Z',
  };
}

describe('Sidebar — секция «Черновики / Свободные сцены» (F-13)', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    container?.remove();
  });

  function renderSidebar(props: {
    chapters?: ChapterMeta[];
    draftScenes?: DraftScene[];
    activeDraftId?: string | null;
    draftActions?: DraftSceneActions;
  }) {
    act(() => {
      root?.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(MemoryRouter, null, createElement(Sidebar, { ...props, demo: true })),
        ),
      );
    });
  }

  it('не рендерит секцию черновиков на страницах без draftScenes и draftActions (например, Dashboard)', () => {
    renderSidebar({
      chapters: [makeChapter('c1', 0, 'Глава 1')],
    });
    expect(container?.textContent).toContain('Глава 1');
    expect(container?.textContent).not.toContain('Черновики / Свободные сцены');
  });

  it('рендерит складную секцию со счётчиком и списком черновиков, поддерживает сворачивание и кнопку «+»', () => {
    const onCreateDraft = vi.fn();
    const onSelectDraft = vi.fn();
    const drafts = [
      makeDraft('d1', 0, 'Сцена в таверне', 120),
      makeDraft('d2', 1, 'Диалог на крыше', 85),
    ];

    renderSidebar({
      chapters: [makeChapter('c1', 0, 'Глава 1')],
      draftScenes: drafts,
      activeDraftId: 'd1',
      draftActions: { onCreateDraft, onSelectDraft },
    });

    expect(container?.textContent).toContain('Черновики / Свободные сцены (2)');
    expect(container?.textContent).toContain('Сцена в таверне');
    expect(container?.textContent).toContain('120 сл');
    expect(container?.textContent).toContain('Диалог на крыше');

    // Сворачивание секции
    const toggleBtn = container?.querySelector('button[aria-expanded="true"]') as HTMLButtonElement;
    expect(toggleBtn).toBeTruthy();
    act(() => {
      toggleBtn.click();
    });
    expect(container?.textContent).not.toContain('Сцена в таверне');

    // Клик по «+» разворачивает секцию и вызывает onCreateDraft
    const addBtn = container?.querySelector('button[aria-label="Новый черновик сцены"]') as HTMLButtonElement;
    expect(addBtn).toBeTruthy();
    act(() => {
      addBtn.click();
    });
    expect(onCreateDraft).toHaveBeenCalledTimes(1);
    expect(container?.textContent).toContain('Сцена в таверне');

    const newScene = Array.from(container!.querySelectorAll('button'))
      .find((button) => button.textContent === 'Новая сцена');
    expect(newScene).toBeDefined();
    act(() => newScene?.click());
    expect(onCreateDraft).toHaveBeenCalledTimes(2);
  });

  it('открывает компактное контекстное меню черновика и вызывает превращение в главу, вставку и удаление через модальные окна', async () => {
    const onConvertDraftToChapter = vi.fn();
    const onInsertDraftIntoChapter = vi.fn();
    const onDeleteDraft = vi.fn();
    const chapters = [
      makeChapter('c1', 0, 'Глава 1'),
      makeChapter('c2', 1, 'Глава 2'),
    ];
    const drafts = [makeDraft('d0', 0, 'Соседняя сцена', 5), makeDraft('d1', 1, 'Ночная погоня', 64)];

    renderSidebar({
      chapters,
      draftScenes: drafts,
      draftActions: {
        onConvertDraftToChapter,
        onInsertDraftIntoChapter,
        onDeleteDraft,
      },
    });

    const menuTrigger = container?.querySelector(
      'button[aria-label="Действия с черновиком: Ночная погоня"]',
    ) as HTMLButtonElement;
    expect(menuTrigger).toBeTruthy();

    // 1. Открытие контекстного меню и вызов модалки «Превратить в отдельную главу…»
    act(() => {
      menuTrigger.click();
    });

    const ctxMenu = container?.querySelector('.ctx-menu');
    expect(ctxMenu).toBeTruthy();
    expect(ctxMenu?.textContent).toContain('Превратить в отдельную главу…');
    expect(ctxMenu?.textContent).toContain('Вставить в существующую главу…');
    expect(ctxMenu?.textContent).toContain('Удалить черновик');

    const convertMenuItem = Array.from(ctxMenu!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Превратить в отдельную главу…'),
    )!;
    act(() => {
      convertMenuItem.click();
    });

    // Меню закрылось, открылась модалка превращения в главу
    expect(container?.querySelector('.ctx-menu')).toBeNull();
    const convertDialog = container?.querySelector('div[aria-labelledby="convert-draft-modal-title"]');
    expect(convertDialog).toBeTruthy();
    expect(convertDialog?.textContent).toContain('Превратить сцену в главу');

    // Переключаем в режим «После выбранной главы» и выбираем главу c1
    const afterBtn = Array.from(convertDialog!.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('После выбранной главы'),
    )!;
    act(() => {
      afterBtn.click();
    });

    const afterSelect = convertDialog?.querySelector('select#convert-after-chapter') as HTMLSelectElement;
    expect(afterSelect).toBeTruthy();
    act(() => {
      afterSelect.value = 'c1';
      afterSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const confirmConvertBtn = Array.from(convertDialog!.querySelectorAll<HTMLButtonElement>('button.btn--primary')).find(
      (b) => b.textContent?.includes('Превратить в главу'),
    )!;
    act(() => {
      confirmConvertBtn.click();
    });
    expect(onConvertDraftToChapter).toHaveBeenCalledWith('d1', { mode: 'after', afterChapterId: 'c1' });

    // 2. Вставить в существующую главу через модалку
    act(() => {
      menuTrigger.click();
    });

    const insertMenuItem = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Вставить в существующую главу…'),
    )!;
    act(() => {
      insertMenuItem.click();
    });

    const insertDialog = container?.querySelector('div[aria-labelledby="insert-draft-modal-title"]');
    expect(insertDialog).toBeTruthy();
    expect(insertDialog?.textContent).toContain('Вставить в существующую главу');

    // Выбираем вставку в начало
    const startPosBtn = Array.from(insertDialog!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Вставить в начало'),
    )!;
    act(() => {
      startPosBtn.click();
    });

    const confirmInsertBtn = Array.from(insertDialog!.querySelectorAll<HTMLButtonElement>('button.btn--primary')).find(
      (b) => b.textContent?.includes('Вставить в главу'),
    )!;
    act(() => {
      confirmInsertBtn.click();
    });
    expect(onInsertDraftIntoChapter).toHaveBeenCalledWith('d1', 'c1', 'start');

    // 3. Удалить черновик через ConfirmDialog
    act(() => {
      menuTrigger.click();
    });

    const deleteMenuItem = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Удалить черновик'),
    )!;
    act(() => {
      deleteMenuItem.click();
    });

    // Меню закрылось, открылся ConfirmDialog (role="alertdialog")
    const alertDialog = container?.querySelector('div[role="alertdialog"]');
    expect(alertDialog).toBeTruthy();
    expect(alertDialog?.textContent).toContain('Удалить свободную сцену «Ночная погоня» (64 слова)?');
    expect(onDeleteDraft).not.toHaveBeenCalled();

    const confirmDeleteBtn = Array.from(alertDialog!.querySelectorAll<HTMLButtonElement>('button.btn--danger-ghost')).find(
      (b) => b.textContent?.includes('Удалить черновик'),
    )!;
    await act(async () => {
      confirmDeleteBtn.click();
    });
    expect(onDeleteDraft).toHaveBeenCalledWith('d1');
  });

  it('позволяет выбрать целевую главу и закрыть модалку без сохранения по кнопке Отмена', () => {
    const onInsertDraftIntoChapter = vi.fn();
    const chapters = [
      makeChapter('c1', 0, 'Первая глава'),
      makeChapter('c2', 1, 'Вторая глава'),
    ];
    const drafts = [makeDraft('d1', 0, 'Эпизод', 50)];

    renderSidebar({
      chapters,
      draftScenes: drafts,
      draftActions: { onInsertDraftIntoChapter },
    });

    const menuTrigger = container?.querySelector(
      'button[aria-label="Действия с черновиком: Эпизод"]',
    ) as HTMLButtonElement;
    act(() => {
      menuTrigger.click();
    });

    const insertMenuItem = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Вставить в существующую главу…'),
    )!;
    act(() => {
      insertMenuItem.click();
    });

    const insertDialog = container?.querySelector('div[role="dialog"]');
    expect(insertDialog).toBeTruthy();

    const select = insertDialog?.querySelector('select#insert-target-chapter') as HTMLSelectElement;
    expect(select).toBeTruthy();
    act(() => {
      select.value = 'c2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Нажимаем Отмена — действие не вызывается, модалка закрывается
    const cancelBtn = Array.from(insertDialog!.querySelectorAll<HTMLButtonElement>('button.btn--ghost')).find(
      (b) => b.textContent?.includes('Отмена'),
    )!;
    act(() => {
      cancelBtn.click();
    });

    expect(onInsertDraftIntoChapter).not.toHaveBeenCalled();
  });

  it('при отсутствии глав в книге пункт «Вставить в существующую главу…» скрыт, доступна только конвертация и удаление', () => {
    const onConvertDraftToChapter = vi.fn();
    const onInsertDraftIntoChapter = vi.fn();
    const onDeleteDraft = vi.fn();
    const drafts = [makeDraft('d1', 0, 'Начало пути', 30)];

    renderSidebar({
      chapters: [],
      draftScenes: drafts,
      draftActions: {
        onConvertDraftToChapter,
        onInsertDraftIntoChapter,
        onDeleteDraft,
      },
    });

    const menuTrigger = container?.querySelector(
      'button[aria-label="Действия с черновиком: Начало пути"]',
    ) as HTMLButtonElement;
    expect(menuTrigger).toBeTruthy();
    expect(menuTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(menuTrigger.getAttribute('aria-haspopup')).toBe('menu');

    act(() => {
      menuTrigger.click();
    });
    expect(menuTrigger.getAttribute('aria-expanded')).toBe('true');

    const ctxMenu = container?.querySelector('.ctx-menu');
    expect(ctxMenu).toBeTruthy();
    expect(ctxMenu?.textContent).toContain('Превратить в отдельную главу…');
    expect(ctxMenu?.textContent).not.toContain('Вставить в существующую главу…');
    expect(ctxMenu?.textContent).toContain('Удалить черновик');

    // Кликаем по «Превратить в отдельную главу…»
    const convertBtn = Array.from(ctxMenu!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Превратить в отдельную главу…'),
    )!;
    act(() => {
      convertBtn.click();
    });

    const dialog = container?.querySelector('div[role="dialog"]');
    expect(dialog).toBeTruthy();
    // При 0 глав кнопки «После выбранной главы» нет
    expect(dialog?.textContent).not.toContain('После выбранной главы');

    // Подтверждаем конвертацию
    const confirmBtn = Array.from(dialog!.querySelectorAll<HTMLButtonElement>('button.btn--primary')).find(
      (b) => b.textContent?.includes('Превратить в главу'),
    )!;
    act(() => {
      confirmBtn.click();
    });

    expect(onConvertDraftToChapter).toHaveBeenCalledWith('d1', { mode: 'end' });
  });

  it('закрывает меню действий по нажатию Escape и возвращает фокус на кнопку вызова', () => {
    const drafts = [makeDraft('d1', 0, 'Пролог сцены', 40)];

    renderSidebar({
      chapters: [makeChapter('c1', 0, 'Глава 1')],
      draftScenes: drafts,
      draftActions: {
        onConvertDraftToChapter: vi.fn(),
      },
    });

    const menuTrigger = container?.querySelector(
      'button[aria-label="Действия с черновиком: Пролог сцены"]',
    ) as HTMLButtonElement;

    act(() => {
      menuTrigger.click();
    });
    expect(container?.querySelector('.ctx-menu')).toBeTruthy();

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(container?.querySelector('.ctx-menu')).toBeNull();
    expect(document.activeElement).toBe(menuTrigger);
  });
});

describe('Sidebar — меню статуса, типа и удаления главы', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    container?.remove();
  });

  function renderSidebar(props: {
    chapters?: ChapterMeta[];
    chapterActions?: ChapterActions;
  }) {
    act(() => {
      root?.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(MemoryRouter, null, createElement(Sidebar, { ...props, demo: true })),
        ),
      );
    });
  }

  it('кнопки статуса называют главу, по меню ходят стрелки, Escape возвращает фокус (B-55)', () => {
    renderSidebar({
      chapters: [makeChapter('c1', 0, 'Маяк'), makeChapter('c2', 1, 'Шторм')],
      chapterActions: { onSelectChapter: vi.fn(), onStatusChange: vi.fn(), onDeleteChapter: vi.fn() },
    });
    const triggers = Array.from(container!.querySelectorAll<HTMLButtonElement>('button[aria-label^="Статус главы"]'));
    expect(triggers.map((b) => b.getAttribute('aria-label'))).toEqual([
      expect.stringContaining('Статус главы «Маяк»:'),
      expect.stringContaining('Статус главы «Шторм»:'),
    ]);

    act(() => triggers[0].click());
    const items = () => Array.from(container!.querySelectorAll<HTMLElement>('div[role="menu"] [role^="menuitem"]'));
    const press = (key: string) => act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
    // Открытое меню начинается с отмеченного статуса.
    expect(document.activeElement).toBe(items()[0]);
    press('ArrowDown');
    expect(document.activeElement).toBe(items()[1]);
    press('End');
    expect(document.activeElement).toBe(items().at(-1));
    press('ArrowDown');
    expect(document.activeElement).toBe(items()[0]);
    press('ArrowUp');
    expect(document.activeElement).toBe(items().at(-1));

    press('Escape');
    expect(container!.querySelector('div[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(triggers[0]);
  });

  it('при полном наборе chapterActions рендерит все 3 секции, 2 разделителя и вызывает колбэки', () => {
    const onSelectChapter = vi.fn();
    const onStatusChange = vi.fn();
    const onTypeChange = vi.fn();
    const onDeleteChapter = vi.fn();

    renderSidebar({
      chapters: [makeChapter('c1', 0, 'Глава 1')],
      chapterActions: { onSelectChapter, onStatusChange, onTypeChange, onDeleteChapter },
    });

    const trigger = container!.querySelector('button[aria-label^="Статус главы"]') as HTMLButtonElement;
    expect(trigger).toBeTruthy();
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    // Открываем меню
    act(() => {
      trigger.click();
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    const menu = container!.querySelector('div[role="menu"][aria-label="Действия с главой"]')!;
    expect(menu).toBeTruthy();
    expect(menu.textContent).toContain('Статус');
    expect(menu.textContent).toContain('Тип главы');
    expect(menu.textContent).toContain('Удалить главу');
    expect(menu.querySelectorAll('[role="separator"]').length).toBe(2);

    // 1. Смена статуса
    const doneBtn = Array.from(menu.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Готово'),
    )!;
    act(() => {
      doneBtn.click();
    });
    expect(onStatusChange).toHaveBeenCalledWith('c1', 'done');
    expect(container!.querySelector('div[role="menu"]')).toBeNull();

    // 2. Смена типа главы
    act(() => {
      trigger.click();
    });
    const prologueBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.includes('Пролог'),
    )!;
    act(() => {
      prologueBtn.click();
    });
    expect(onTypeChange).toHaveBeenCalledWith('c1', 'prologue');
    expect(container!.querySelector('div[role="menu"]')).toBeNull();

    // 3. Удаление главы: сначала Отмена, затем подтверждение
    act(() => {
      trigger.click();
    });
    const deleteTrigger = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Удалить главу',
    )!;
    act(() => {
      deleteTrigger.click();
    });
    expect(container!.textContent).toContain('Удалить главу «Глава 1»? В демо корзины нет.');
    expect(onDeleteChapter).not.toHaveBeenCalled();

    const cancelBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Отмена',
    )!;
    act(() => {
      cancelBtn.click();
    });
    expect(onDeleteChapter).not.toHaveBeenCalled();
    expect(container!.textContent).toContain('Удалить главу');

    const deleteTrigger2 = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Удалить главу',
    )!;
    act(() => {
      deleteTrigger2.click();
    });
    const confirmDeleteBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Удалить',
    )!;
    act(() => {
      confirmDeleteBtn.click();
    });
    expect(onDeleteChapter).toHaveBeenCalledWith('c1');
    expect(container!.querySelector('div[role="menu"]')).toBeNull();
  });

  it('закрывает меню главы по Escape и возвращает фокус на кнопку', () => {
    renderSidebar({
      chapters: [makeChapter('c1', 0, 'Глава 1')],
      chapterActions: { onDeleteChapter: vi.fn() },
    });

    const trigger = container!.querySelector('button[aria-label^="Статус главы"]') as HTMLButtonElement;
    act(() => {
      trigger.click();
    });
    expect(container!.querySelector('div[role="menu"]')).toBeTruthy();

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container!.querySelector('div[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('при частичном наборе chapterActions рендерит только переданные секции без лишних разделителей', () => {
    const cases: Array<{
      actions: { onStatusChange?: () => void; onTypeChange?: () => void; onDeleteChapter?: () => void };
      hasStatus: boolean;
      hasType: boolean;
      hasDelete: boolean;
      separators: number;
    }> = [
      { actions: { onDeleteChapter: vi.fn() }, hasStatus: false, hasType: false, hasDelete: true, separators: 0 },
      { actions: { onStatusChange: vi.fn() }, hasStatus: true, hasType: false, hasDelete: false, separators: 0 },
      { actions: { onTypeChange: vi.fn() }, hasStatus: false, hasType: true, hasDelete: false, separators: 0 },
      { actions: { onStatusChange: vi.fn(), onTypeChange: vi.fn() }, hasStatus: true, hasType: true, hasDelete: false, separators: 1 },
      { actions: { onStatusChange: vi.fn(), onDeleteChapter: vi.fn() }, hasStatus: true, hasType: false, hasDelete: true, separators: 1 },
      { actions: { onTypeChange: vi.fn(), onDeleteChapter: vi.fn() }, hasStatus: false, hasType: true, hasDelete: true, separators: 1 },
    ];

    for (const c of cases) {
      // Закрываем меню через свежий перерендер со сменой ключа (размонтирование)
      act(() => { root?.unmount(); });
      root = createRoot(container!);
      renderSidebar({
        chapters: [makeChapter('c1', 0, 'Глава 1')],
        chapterActions: c.actions,
      });
      act(() => {
        (container!.querySelector('button[aria-label^="Статус главы"]') as HTMLButtonElement).click();
      });
      const menu = container!.querySelector('div[role="menu"]')!;
      expect(menu).toBeTruthy();
      expect(menu.textContent?.includes('Статус') ?? false).toBe(c.hasStatus);
      expect(menu.textContent?.includes('Тип главы') ?? false).toBe(c.hasType);
      expect(menu.textContent?.includes('Удалить главу') ?? false).toBe(c.hasDelete);
      expect(menu.querySelectorAll('[role="separator"]').length).toBe(c.separators);
    }
  });

  it('без мутирующих chapterActions (или только с onSelectChapter) рендерит неинтерактивный span с role="img" без меню', () => {
    renderSidebar({
      chapters: [makeChapter('c1', 0, 'Глава 1')],
      chapterActions: { onSelectChapter: vi.fn() },
    });

    expect(container!.querySelector('button[aria-label^="Статус главы"]')).toBeNull();
    const indicator = container!.querySelector('span[role="img"][aria-label="Статус: Черновик"]') as HTMLSpanElement;
    expect(indicator).toBeTruthy();
    expect(indicator.getAttribute('title')).toBe('Статус: Черновик');

    act(() => {
      indicator.click();
    });
    expect(container!.querySelector('div[role="menu"]')).toBeNull();
  });
});


// B-52: Enter на главе — «открыть и писать»; мышь и касание фокус в текст не уводят.
describe('Sidebar — глава открыта с клавиатуры (B-52)', () => {
  let root: Root;
  let container: HTMLDivElement;
  beforeEach(() => {
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  function show(chapterActions: ChapterActions) {
    act(() => {
      root.render(
        createElement(
          QueryClientProvider,
          { client: new QueryClient() },
          createElement(MemoryRouter, null, createElement(Sidebar, {
            demo: true,
            chapters: [makeChapter('c1', 0, 'Глава 1'), makeChapter('c2', 1, 'Глава 2')],
            activeChapterId: 'c1',
            chapterActions,
          })),
        ),
      );
    });
  }
  const item = (n: number) => container.querySelectorAll<HTMLButtonElement>('nav[aria-label="Главы книги"] button.sb-item')[n];
  // Enter и Space на кнопке дают click с detail = 0, мышь и касание — detail ≥ 1.
  const click = (el: HTMLElement, detail: number) =>
    act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })); });

  it('клик с клавиатуры выбирает главу и просит перевести курсор в текст', () => {
    const onSelectChapter = vi.fn();
    const onOpenedByKeyboard = vi.fn();
    show({ onSelectChapter, onOpenedByKeyboard });
    click(item(1), 0);
    expect(onSelectChapter).toHaveBeenCalledWith('c2');
    expect(onOpenedByKeyboard).toHaveBeenCalledWith('c2');
  });

  it('то же для уже открытой главы: Enter на ней тоже ведёт к тексту', () => {
    const onOpenedByKeyboard = vi.fn();
    show({ onSelectChapter: vi.fn(), onOpenedByKeyboard });
    click(item(0), 0);
    expect(onOpenedByKeyboard).toHaveBeenCalledWith('c1');
  });

  it('клик мышью выбирает главу, но фокус в текст не просит', () => {
    const onSelectChapter = vi.fn();
    const onOpenedByKeyboard = vi.fn();
    show({ onSelectChapter, onOpenedByKeyboard });
    click(item(1), 1);
    expect(onSelectChapter).toHaveBeenCalledWith('c2');
    expect(onOpenedByKeyboard).not.toHaveBeenCalled();
  });
});

describe('Sidebar — свободные сцены не загрузились', () => {
  const show = (load: DraftSceneActions['load']) => {
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    act(() => root.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(MemoryRouter, null,
      createElement(Sidebar, { chapters: [], draftScenes: [], draftActions: { onCreateDraft: vi.fn(), load } })))));
    return { container, close: () => { act(() => root.unmount()); container.remove(); } };
  };

  it('говорит о сбое и даёт повторить, а «(0)» и «Новая сцена» не показывает', () => {
    const retry = vi.fn();
    const { container, close } = show({ failed: true, retrying: false, retry });
    expect(container.textContent).toContain('Сцены не загрузились');
    expect(container.textContent).not.toContain('(0)');
    expect(container.textContent).not.toContain('Новая сцена');
    act(() => { [...container.querySelectorAll('button')].find((b) => b.textContent === 'Повторить')!.click(); });
    expect(retry).toHaveBeenCalledTimes(1);
    close();
  });

  it('пока грузятся, счётчика нет, а сцену завести можно', () => {
    const { container, close } = show({ failed: false, retrying: true, retry: vi.fn() });
    expect(container.textContent).not.toContain('(0)');
    expect(container.textContent).not.toContain('не загрузились');
    expect(container.textContent).toContain('Новая сцена');
    close();
  });
});

describe('Sidebar — книга ещё не загрузилась', () => {
  it('не подписывает панель названием и автором демо-романа', () => {
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    act(() => {
      root.render(
        createElement(
          QueryClientProvider,
          { client: new QueryClient() },
          createElement(MemoryRouter, null, createElement(Sidebar, {})),
        ),
      );
    });
    expect(container.querySelector('.sb-book-title')?.textContent).toBe('Загрузка…');
    expect(container.querySelector('.sb-book-author')?.textContent).toBe('');
    act(() => root.unmount());
    container.remove();
  });
});

describe('Sidebar: фокус после меню главы и свободной сцены', () => {
  let root: Root;
  let host: HTMLDivElement;
  let chapters: ChapterMeta[];
  let draftScenes: DraftScene[];
  const onStatusChange = vi.fn();
  const onTypeChange = vi.fn();
  const onDeleteChapter = vi.fn((id: string) => { chapters = chapters.filter((c) => c.id !== id); });
  const onDeleteDraft = vi.fn(async (id: string) => { draftScenes = draftScenes.filter((d) => d.id !== id); show(); });

  function show() {
    root.render(createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(MemoryRouter, null, createElement(Sidebar, {
        demo: true, chapters, draftScenes,
        chapterActions: { onCreateChapter: vi.fn(), onStatusChange, onTypeChange, onDeleteChapter } as unknown as ChapterActions,
        draftActions: { onCreateDraft: vi.fn(), onDeleteDraft, onConvertDraftToChapter: vi.fn(), onInsertDraftIntoChapter: vi.fn() } as unknown as DraftSceneActions,
      }))));
  }

  beforeEach(() => {
    chapters = [makeChapter('c1', 0, 'Первая'), makeChapter('c2', 1, 'Вторая')];
    draftScenes = [makeDraft('d1', 0, 'Причал'), makeDraft('d2', 1, 'Шторм')];
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(show);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  /** Кнопка сначала получает фокус, как в браузере: без этого потерянный фокус не заметен. */
  const press = (el: HTMLElement) => act(async () => {
    el.focus();
    el.click();
    await new Promise((r) => setTimeout(r, 40));
  });
  const button = (name: string) => document.querySelector<HTMLElement>(`.sb-status-btn[aria-label*="${name}"]`)!;
  const inside = (box: string, text: string) =>
    [...document.querySelectorAll<HTMLElement>(`${box} button`)].find((b) => b.textContent!.startsWith(text))!;

  it.each([['В работе', onStatusChange], ['Пролог', onTypeChange]])('выбрано «%s»: фокус на кнопке меню той же главы', async (text, action) => {
    await press(button('Первая'));
    await press(inside('[role="menu"]', text));
    expect(action).toHaveBeenCalled();
    expect(document.activeElement).toBe(button('Первая'));
  });

  it('«Отмена» в вопросе об удалении: фокус на «Удалить главу»', async () => {
    await press(button('Первая'));
    await press(inside('[role="menu"]', 'Удалить главу'));
    await press(inside('[role="menu"]', 'Отмена'));
    expect(document.activeElement).toBe(inside('[role="menu"]', 'Удалить главу'));
  });

  it('глава удалена: фокус на соседней, после последней — на «Новая глава»', async () => {
    for (const [title, next] of [['Первая', () => button('Вторая')], ['Вторая', () => inside('.sb-list', 'Новая глава')]] as const) {
      await press(button(title));
      await press(inside('[role="menu"]', 'Удалить главу'));
      await press(inside('[role="menu"]', 'Удалить'));
      act(show);
      expect(document.activeElement).toBe(next());
    }
  });

  it.each(['Превратить', 'Вставить', 'Удалить'])('окно сцены «%s» закрыто: фокус на её кнопке меню', async (text) => {
    await press(button('Причал'));
    await press(inside('[role="menu"]', text));
    await press(inside('[role$="dialog"]', 'Отмена'));
    expect(document.activeElement).toBe(button('Причал'));
  });

  it('сцена удалена: фокус на соседней', async () => {
    await press(button('Причал'));
    await press(inside('[role="menu"]', 'Удалить'));
    await press(inside('[role$="dialog"]', 'Удалить'));
    expect(onDeleteDraft).toHaveBeenCalledWith('d1');
    expect(document.activeElement).toBe(button('Шторм'));
  });
});
