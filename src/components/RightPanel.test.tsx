// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RightPanel } from './RightPanel';
import { useKeyboardShortcuts } from '../lib/useKeyboardShortcuts';
import type { Character } from '../lib/characters';
import type { ChapterMemberRow } from '../lib/crossrefs';
import { noteDeleteQuestion, type Note } from '../lib/notes';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

const mockCharacters: Character[] = [
  {
    id: 'char-anna',
    book_id: 'book-1',
    user_id: 'user-1',
    name: 'Анна Каренина',
    role: 'protagonist',
    position: 0,
    age: 28,
    quote: 'Все счастливые семьи похожи друг на друга',
    personality: 'Умная, страстная',
    appearance: 'Темные кудри',
    interior_life: '',
    exterior_life: '',
    gap: '',
    backstory: '',
    notes: '',
    avatar_url: null,
    aliases: ['Анна'],
    created_at: '',
    updated_at: '',
  },
  {
    id: 'char-alexey',
    book_id: 'book-1',
    user_id: 'user-1',
    name: 'Алексей Вронский',
    role: 'secondary',
    position: 1,
    age: 25,
    quote: 'Любовь побеждает всё',
    personality: 'Офицер, решительный',
    appearance: 'Статный',
    interior_life: '',
    exterior_life: '',
    gap: '',
    backstory: '',
    notes: '',
    avatar_url: 'https://example.com/avatar.jpg',
    aliases: ['Вронский'],
    created_at: '',
    updated_at: '',
  },
];

const mockMembers: ChapterMemberRow[] = mockCharacters.map((character, index) => ({
  character_id: character.id,
  is_pov: index === 0,
  auto_detected: true,
  manually_added: index === 1,
  characters: character,
}));
const mockRelationships = [{
  id: 'rel-1', book_id: 'book-1', user_id: 'user-1', char_a_id: 'char-alexey', char_b_id: 'char-anna',
  label_a: 'любовник', label_b: 'любимый', is_secret: true, created_at: '', updated_at: '',
}];
const rpc = vi.hoisted(() => vi.fn());
vi.mock('../lib/supabase', async (original) => ({
  ...(await original<typeof import('../lib/supabase')>()),
  supabase: { rpc },
}));

let mockNotes: Note[] = [
  {
    id: 'note-1',
    book_id: 'book-1',
    chapter_id: 'chap-1',
    user_id: 'user-1',
    kind: 'idea',
    text: 'Заметка к главе',
    position: 0,
    custom_color: null,
    custom_label: null,
    created_at: '',
    updated_at: '',
  },
  {
    id: 'note-general',
    book_id: 'book-1',
    chapter_id: null,
    user_id: 'user-1',
    kind: 'important',
    text: 'Общая заметка всей книги',
    position: 1,
    custom_color: null,
    custom_label: null,
    created_at: '',
    updated_at: '',
  },
];

vi.mock('../lib/queries', async (original) => ({
  ...(await original<typeof import('../lib/queries')>()),
  useNotes: () => notesQuery.failed ? { data: undefined, errorUpdateCount: 1, ...(notesQuery.retrying ? { isPending: true, error: null, fetchStatus: 'fetching' } : { isPending: false, error: new Error('boom'), fetchStatus: 'idle' }), refetch: notesQuery.refetch } : (notArrived.notes ? { data: undefined, isPending: true, fetchStatus: notArrived.offline ? 'paused' : 'fetching' } : { data: mockNotes }),
  useChapterMembers: () => ({ data: mockMembers }),
  useCharacters: () => (notArrived.characters ? { data: undefined, isFetching: false, fetchStatus: notArrived.offline ? 'paused' : 'idle' } : { data: mockCharacters }),
  useRelationships: () => ({ data: mockRelationships }),
  useLocations: () => ({ data: [{ id: 'loc-rivendell', name: 'Ривенделл', type: 'city' }, { id: 'loc-none', name: 'Мордор', type: 'city' }] }),
  useChapters: () => ({ data: chapterList.data }),
  useChapterContent: () => ({ data: { content: '<p>Чужой текст</p>' } }),
}));

const chapterList = vi.hoisted(() => ({ data: [] as { id: string; title: string; position: number; created_at: string }[] }));
const notArrived = vi.hoisted(() => ({ notes: false, characters: false, offline: false }));
const notesQuery = vi.hoisted(() => ({ failed: false, retrying: false, refetch: vi.fn() }));
const historyState = vi.hoisted(() => ({ data: [] as unknown[] | undefined }));
vi.mock('../lib/useRelationshipHistory', () => ({
  useRelationshipHistory: () => ({ data: historyState.data }),
}));

const onAdd = vi.hoisted(() => vi.fn());
const noteSaving = vi.hoisted(() => ({ on: false }));
vi.mock('../lib/useNoteMutations', () => ({
  useNoteMutations: () => ({
    onAdd,
    onUpdate: vi.fn(),
    onDelete: vi.fn(),
    isSaving: noteSaving.on,
  }),
}));

let root: Root | null = null;
let queryClient: QueryClient;
function mount(props?: Partial<Parameters<typeof RightPanel>[0]>): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  act(() => {
    root!.render(
      createElement(QueryClientProvider, { client: queryClient }, createElement(RightPanel, {
        bookId: 'book-1',
        chapterId: 'chap-1',
        chapterTitle: 'Глава 1',
        userId: 'user-1',
        ...props,
      })),
    );
  });
  return el;
}

beforeEach(() => {
  chapterList.data = [{ id: 'chap-1', title: 'Глава 1', position: 0, created_at: '2026-01-01' }];
  historyState.data = [];
  notesQuery.failed = false;
  notesQuery.retrying = false;
  notArrived.notes = false;
  notArrived.characters = false;
  notArrived.offline = false;
  Element.prototype.scrollIntoView = vi.fn(); // в jsdom его нет
  mockNavigate.mockClear();
  rpc.mockReset().mockResolvedValue({ error: null });
  queryClient = new QueryClient();
});

afterEach(() => {
  act(() => root?.unmount());
  queryClient.clear();
  document.body.innerHTML = '';
});

describe('RightPanel: оживление блока «Персонажи главы» (Сценарий 1)', () => {
  it('отделяет выбор рассказчика от списка участников сцены', () => {
    const el = mount();
    const pov = el.querySelector('[aria-label="От чьего лица (POV)"]');
    const scene = el.querySelector('[aria-label="Персонажи главы"]');
    expect(pov).not.toBeNull();
    expect(pov?.textContent).toContain('Анна Каренина');
    expect(pov?.textContent).not.toContain('Алексей Вронский');
    expect(scene?.textContent).toContain('Алексей Вронский');
    expect(scene?.textContent).toContain('Добавить персонажа');
  });

  function button(el: HTMLElement, label: string) {
    return [...el.querySelectorAll('button')].find((item) => (item.getAttribute('aria-label') ?? item.textContent) === label)!;
  }

  it('заменяет и снимает POV с инвалидированием Структуры и списка сцены', async () => {
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const el = mount();
    act(() => button(el, 'Сменить POV: Анна Каренина').click());
    await act(async () => button(el, 'Алексей Вронский').click());
    expect(rpc).toHaveBeenCalledWith('change_chapter_character_links', {
      p_chapter_ids: ['chap-1'], p_character_id: 'char-alexey', p_link: 'pov', p_enabled: true,
      p_replace: false, p_previous_pov_id: 'char-anna',
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['chapter-pov-map', 'book-1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['chapter-members', 'chap-1', 'v2'] });
    await act(async () => button(el, 'Снять POV: Анна Каренина').click());
    expect(rpc).toHaveBeenLastCalledWith('change_chapter_character_links', {
      p_chapter_ids: ['chap-1'], p_character_id: 'char-anna', p_link: 'pov', p_enabled: false, p_replace: false,
    });
  });

  it.each([
    ['Снять POV: Анна Каренина', 'От чьего лица (POV)', 'Персонажи главы'],
    ['Открепить от главы: Алексей Вронский', 'Персонажи главы', 'От чьего лица (POV)'],
  ])('показывает ошибку действия «%s» в блоке, где оно выполнялось', async (action, own, other) => {
    rpc.mockResolvedValue({ error: new Error('boom') });
    const el = mount();
    await act(async () => button(el, action).click());
    await vi.waitFor(() => expect(el.querySelector(`[aria-label="${own}"] [role="alert"]`)).not.toBeNull());
    expect(el.querySelector(`[aria-label="${other}"] [role="alert"]`)).toBeNull();
  });

  it('позволяет прикрепить и открепить участника отдельно от POV', async () => {
    const el = mount();
    act(() => button(el, 'Добавить персонажа').click());
    const picker = el.querySelector<HTMLElement>('.rp-character-options')!;
    await act(async () => button(picker, 'Анна Каренина').click());
    expect(rpc).toHaveBeenLastCalledWith('change_chapter_character_links', {
      p_chapter_ids: ['chap-1'], p_character_id: 'char-anna', p_link: 'manual', p_enabled: true, p_replace: false,
    });
    await act(async () => button(el, 'Открепить от главы: Алексей Вронский').click());
    expect(rpc).toHaveBeenLastCalledWith('change_chapter_character_links', {
      p_chapter_ids: ['chap-1'], p_character_id: 'char-alexey', p_link: 'manual', p_enabled: false, p_replace: false,
    });
  });

  // Мутация React Query без сети по умолчанию ждёт её молча: кнопки блока не отвечали бы без объяснения.
  it('без сети называет причину и не блокирует кнопки', async () => {
    rpc.mockRejectedValue(new TypeError('Failed to fetch'));
    onlineManager.setOnline(false);
    try {
      const el = mount();
      act(() => button(el, 'Добавить персонажа').click());
      await act(async () => button(el.querySelector<HTMLElement>('.rp-character-options')!, 'Анна Каренина').click());
      // React Query сообщает об ошибке следующим тактом таймера, а не сразу после клика.
      await vi.waitFor(() => expect(el.querySelector('[aria-label="Персонажи главы"] [role="alert"]')?.textContent).toMatch(/соединения/));
      expect(button(el, 'Добавить персонажа').getAttribute('aria-disabled')).not.toBe('true');
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('по Escape закрывает список и возвращает фокус на кнопку', () => {
    const el = mount();
    const trigger = button(el, 'Добавить персонажа');
    act(() => trigger.click());
    expect(document.activeElement?.textContent).toBe('Анна Каренина');
    act(() => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(el.querySelector('.rp-character-options')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  function typingInText() {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.tabIndex = 0;
    document.body.appendChild(editor);
    editor.focus();
    return editor;
  }
  /** Нажатие мышью, как в браузере: фокус уходит на кнопку, если mousedown не отменён. */
  async function mouse(target: HTMLElement) {
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => { target.dispatchEvent(down); });
    if (!down.defaultPrevented) act(() => target.focus());
    await act(async () => target.click());
  }
  const options = (el: HTMLElement) => el.querySelector<HTMLElement>('.rp-character-options');

  it.each(['Назначить персонажа', 'Escape', 'та же кнопка'])('список открыт посреди набора, закрыт (%s): курсор снова в тексте', async (how) => {
    const el = mount();
    const editor = typingInText();
    await mouse(button(el, 'Добавить персонажа'));
    expect(options(el)!.contains(document.activeElement)).toBe(true);
    if (how === 'Escape') act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    else await mouse(how === 'та же кнопка' ? button(el, 'Добавить персонажа') : button(options(el)!, 'Анна Каренина'));
    expect(options(el)).toBeNull();
    expect(document.activeElement).toBe(editor);
  });

  it('досье и открепление мышью курсор из текста не забирают', async () => {
    const el = mount();
    const editor = typingInText();
    await mouse(button(el, 'Алексей Вронский'));
    await mouse(button(el, 'Закрыть досье'));
    await mouse(button(el, 'Открепить от главы: Алексей Вронский'));
    await mouse(button(el, 'Снять POV: Анна Каренина'));
    expect(document.activeElement).toBe(editor);
  });

  it('удержанный Enter открывает список, но никого не выбирает', () => {
    const el = mount();
    act(() => button(el, 'Добавить персонажа').click());
    const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    act(() => { document.activeElement!.dispatchEvent(held); });
    expect(held.defaultPrevented).toBe(true);
  });

  it('ссылка в связи сохраняет контекст главы редактора', () => {
    const el = mount({ focusedCharacterId: 'char-anna', focusedCharacterTs: 99 });
    const link = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Связи персонажа'))!;
    expect(link).toBeDefined();
    act(() => link.click());
    expect(mockNavigate).toHaveBeenCalledWith('/books/book-1/characters?character=char-anna&view=relationships&chapter=chap-1&from=editor');
  });
  it('рендерит список персонажей главы с кликабельными кнопками-аватарками', () => {
    const el = mount();
    const membersBlock = el.querySelector('.rp-members');
    expect(membersBlock).not.toBeNull();

    const buttons = el.querySelectorAll<HTMLButtonElement>('button[data-member-id]');
    expect(buttons).toHaveLength(2);

    expect(buttons[0].getAttribute('data-member-id')).toBe('char-anna');
    expect(buttons[0].textContent).toContain('Анна Каренина');
    expect(buttons[0].textContent).toContain('POV');

    expect(buttons[1].getAttribute('data-member-id')).toBe('char-alexey');
    expect(buttons[1].textContent).toContain('Алексей Вронский');
  });

  it('при клике по аватарке открывает досье персонажа и подсвечивает кнопку рамкой/кольцом', () => {
    const el = mount();
    const annaBtn = el.querySelector<HTMLButtonElement>('button[data-member-id="char-anna"]')!;

    // До клика: досье закрыто
    expect(el.querySelector('.rp-char-dossier')).toBeNull();
    expect(annaBtn.classList.contains('rp-member-btn--selected')).toBe(false);

    // Клик по Анне
    act(() => {
      annaBtn.click();
    });

    // После клика: кнопка выбрана, карточка досье открыта
    expect(annaBtn.classList.contains('rp-member-btn--selected')).toBe(true);
    expect(annaBtn.getAttribute('aria-expanded')).toBe('true');

    const dossier = el.querySelector('.rp-char-dossier');
    expect(dossier).not.toBeNull();
    expect(dossier?.textContent).toContain('Анна Каренина');
    expect(dossier?.textContent).toContain('Главный герой');
    expect(dossier?.textContent).toContain('Все счастливые семьи похожи друг на друга');
    expect(dossier?.textContent).toContain('Темные кудри');
    expect(dossier?.textContent).toContain('Умная, страстная');
  });

  it('кнопка «В картотеку →» переходит по ссылке /books/:id/characters?char=:charId', () => {
    const el = mount();
    const alexeyBtn = el.querySelector<HTMLButtonElement>('button[data-member-id="char-alexey"]')!;

    act(() => {
      alexeyBtn.click();
    });

    const link = el.querySelector<HTMLButtonElement>('.rp-char-dossier-link')!;
    expect(link).not.toBeNull();
    expect(link.textContent).toBe('В картотеку →');

    act(() => {
      link.click();
    });

    expect(mockNavigate).toHaveBeenCalledWith('/books/book-1/characters?char=char-alexey');
  });

  it('кнопка ✕ закрывает карточку досье и снимает выделение', () => {
    const el = mount();
    const annaBtn = el.querySelector<HTMLButtonElement>('button[data-member-id="char-anna"]')!;

    act(() => {
      annaBtn.click();
    });
    expect(el.querySelector('.rp-char-dossier')).not.toBeNull();

    const closeBtn = el.querySelector<HTMLButtonElement>('.rp-char-dossier-close')!;
    act(() => {
      closeBtn.click();
    });

    expect(el.querySelector('.rp-char-dossier')).toBeNull();
    expect(annaBtn.classList.contains('rp-member-btn--selected')).toBe(false);
  });

  it('повторный клик по тому же персонажу закрывает досье (toggle)', () => {
    const el = mount();
    const annaBtn = el.querySelector<HTMLButtonElement>('button[data-member-id="char-anna"]')!;

    act(() => {
      annaBtn.click();
    });
    expect(el.querySelector('.rp-char-dossier')).not.toBeNull();

    act(() => {
      annaBtn.click();
    });
    expect(el.querySelector('.rp-char-dossier')).toBeNull();
  });

  it('при внешнем фокусе (focusedCharacterId из текста) переключает на вкладку Заметки и открывает досье', async () => {
    const el = mount({
      focusedCharacterId: 'char-alexey',
      focusedCharacterTs: 12345,
    });

    // Карточка досье должна быть сразу открыта для Алексея
    const dossier = el.querySelector('.rp-char-dossier');
    expect(dossier).not.toBeNull();
    expect(dossier?.textContent).toContain('Алексей Вронский');
    expect(dossier?.textContent).toContain('Второстепенный');

    // Кнопка Алексея подсвечена
    const alexeyBtn = el.querySelector<HTMLButtonElement>('button[data-member-id="char-alexey"]')!;
    expect(alexeyBtn.classList.contains('rp-member-btn--selected')).toBe(true);

    // Вкладка «Заметки» активна
    const notesTab = el.querySelector('#rp-tab-notes')!;
    expect(notesTab.getAttribute('aria-selected')).toBe('true');

    // Фокус приходит кадром позже: не дождаться — он уйдёт в следующий тест.
    await vi.waitFor(() => expect(document.activeElement).toBe(alexeyBtn));
  });

  it('заметки к главе остаются на месте прямо под блоком персонажей', () => {
    const el = mount();
    expect(el.querySelector('.rp-members')).not.toBeNull();
    expect(el.textContent).toContain('Заметка к главе');
  });

  it('в свободной сцене (черновике) заметки других глав и общие заметки не утекают', () => {
    const el = mount({ chapterId: undefined, isDraft: true, draftId: 'draft-scene-1' });
    // Заметка от chap-1 НЕ должна отображаться
    expect(el.textContent).not.toContain('Заметка к главе');
    // Общая заметка книги также НЕ должна вываливаться в черновик
    expect(el.textContent).not.toContain('Общая заметка всей книги');
    // Показывается изолированное состояние
    expect(el.textContent).toContain('Заметок для этого черновика нет');
  });

  it('в свободной сцене (черновике) во вкладке Версии показывает корректный статус вместо Выберите главу', () => {
    const el = mount({ chapterId: undefined, isDraft: true, draftId: 'draft-scene-1' });
    const versionsTab = el.querySelector<HTMLButtonElement>('#rp-tab-versions')!;
    act(() => {
      versionsTab.click();
    });
    expect(el.textContent).toContain('История версий доступна только для глав книги');
    expect(el.textContent).not.toContain('Выберите главу');
  });
});

describe('RightPanel: отношения героев главы', () => {
  it('показывает связь между героями главы с подписями и пометкой секрета', () => {
    const el = mount();
    const group = el.querySelector('[aria-label="Отношения героев в этой главе"]');
    expect(group).not.toBeNull();
    expect(group?.textContent).toContain('Анна Каренина');
    expect(group?.textContent).toContain('Алексей Вронский');
    expect(group?.querySelector('button')?.getAttribute('aria-label')).toContain('секретная связь');
  });

  it('открывает граф на состоянии этой главы', () => {
    const el = mount();
    act(() => { el.querySelector<HTMLButtonElement>('.rp-rel')!.click(); });
    const url = mockNavigate.mock.calls.at(-1)![0] as string;
    expect(url).toContain('/books/book-1/characters?');
    expect(url).toContain('view=relationships');
    expect(url).toContain('chapter=chap-1');
    expect(url).toContain('from=editor');
  });
});

describe('RightPanel: тёзки', () => {
  it.each([['список героев книги пришёл', true], ['ещё не пришёл', false]])('%s: в главе и в отношениях с той же пометкой, что в меню выбора', (_name, arrived) => {
    notArrived.characters = !arrived;
    const before = mockCharacters[1].name;
    mockCharacters[1].name = 'Анна Каренина';
    try {
      const el = mount();
      const names = [...el.querySelectorAll('[aria-label="Персонажи главы"] .rp-member-name')].map((n) => n.textContent);
      expect(names).toEqual(['Анна Каренина · главный герой', 'Анна Каренина · второстепенный']);
      expect(el.querySelector('[aria-label="От чьего лица (POV)"] .rp-member-name')?.textContent).toBe(names[0]);
      expect(el.querySelector('[data-member-id="char-anna"]')?.getAttribute('aria-label')).toBe(`${names[0]} (POV)`);
      expect(el.querySelector(`[aria-label="Открепить от главы: ${names[1]}"]`)).not.toBeNull();
      expect(el.querySelector('.rp-rel-names')?.textContent).toContain(names[1]);
    } finally { mockCharacters[1].name = before; }
  });
});

describe('RightPanel: места в главе', () => {
  it('показывает только места, упомянутые в тексте главы, и ведёт на карту с выбранным местом', () => {
    const el = mount({ currentContent: '<p>Они пришли в Ривенделле к вечеру.</p>' });
    const group = el.querySelector('[aria-label="Места в этой главе"]');
    expect(group?.textContent).toContain('Ривенделл');
    expect(group?.textContent).not.toContain('Мордор');
    act(() => { group!.querySelector<HTMLButtonElement>('button')!.click(); });
    expect(mockNavigate).toHaveBeenLastCalledWith('/books/book-1/map?loc=loc-rivendell');
  });

  it('без упоминаний блока нет', () => {
    const el = mount({ currentContent: '<p>Просто текст.</p>' });
    expect(el.querySelector('[aria-label="Места в этой главе"]')).toBeNull();
  });
});

describe('RightPanel: история отношений не загрузилась', () => {
  it('не называет состояние «к концу главы»', () => {
    historyState.data = undefined;
    const el = mount();
    const group = el.querySelector('[aria-label="Отношения героев в этой главе"]');
    expect(group?.textContent).toContain('Отношения');
    expect(group?.textContent).not.toContain('к концу главы');
  });
});

describe('RightPanel: заметки не загрузились', () => {
  it('говорит о сбое и даёт повторить, а не пишет, что заметок нет', () => {
    notesQuery.failed = true;
    const el = mount();
    expect(el.textContent).toContain('Заметки не загрузились');
    expect(el.textContent).not.toContain('Заметок для этой главы нет');
    act(() => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Повторить')!.click(); });
    expect(notesQuery.refetch).toHaveBeenCalledTimes(1);
  });

  it('во время повтора сообщение остаётся, а рядом не появляется вторая «Загрузка…»', () => {
    notesQuery.failed = true;
    notesQuery.retrying = true;
    const el = mount();
    expect(el.textContent).toContain('Заметки не загрузились');
    expect([...el.querySelectorAll('button')].find((b) => b.textContent === 'Загружаем…')?.disabled).toBe(true);
    expect(el.textContent).not.toContain('Загрузка…');
  });
});

describe('RightPanel: первый герой книги', () => {
  it('создаётся прямо из блока «Персонажи главы»', () => {
    const saved = mockCharacters.splice(0);
    try {
      const el = mount();
      const button = [...el.querySelectorAll('button')].find((b) => b.textContent === '+ Создать персонажа')!;
      act(() => { button.click(); });
      expect(mockNavigate).toHaveBeenLastCalledWith('/books/book-1/characters?create=true');
    } finally {
      mockCharacters.push(...saved);
    }
  });
});

describe('RightPanel: курсор возвращается в текст после заметки', () => {
  it('кнопка не забирает фокус, после «Отмена» он снова в редакторе', () => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.tabIndex = 0;
    document.body.appendChild(editor);
    const el = mount();
    editor.focus();

    const add = el.querySelector<HTMLButtonElement>('.rp-add-note')!;
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => { add.dispatchEvent(down); add.click(); });
    expect(down.defaultPrevented).toBe(true);
    expect(document.activeElement).not.toBe(editor);

    const cancel = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Отмена')!;
    act(() => { cancel.click(); });
    expect(document.activeElement).toBe(editor);
  });

  it('вкладка, открытая мышью посреди набора, курсор из текста не забирает; без набора фокус на ней', () => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.tabIndex = 0;
    document.body.appendChild(editor);
    const el = mount();
    const tab = el.querySelector<HTMLButtonElement>('#rp-tab-versions')!;
    const pressed = () => {
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      act(() => { tab.dispatchEvent(down); });
      return down.defaultPrevented;
    };
    editor.focus();
    expect(pressed()).toBe(true);
    // Стрелки между вкладками работают только с фокусом на вкладке.
    editor.blur();
    expect(pressed()).toBe(false);
  });

  it.each([['из текста — снова в тексте', true], ['с клавиатуры — на карандаше той же заметки', false]])('правка заметки начата %s', (_name, fromText) => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.tabIndex = 0;
    document.body.appendChild(editor);
    const el = mount();
    const pencil = () => el.querySelector<HTMLButtonElement>('[aria-label="Редактировать заметку"]')!;
    (fromText ? editor : pencil()).focus();
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => { pencil().dispatchEvent(down); pencil().click(); });
    expect(down.defaultPrevented).toBe(true);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Текст заметки');

    const cancel = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Отмена')!;
    act(() => { cancel.focus(); cancel.click(); });
    expect(document.activeElement).toBe(fromText ? editor : pencil());
  });

  it('автор набирал название главы: после «Отмены» курсор снова в названии', () => {
    const title = document.body.appendChild(document.createElement('textarea'));
    title.className = 'sheet-title';
    const el = mount();
    title.focus();
    act(() => { el.querySelector<HTMLButtonElement>('[aria-label="Добавить заметку"]')!.click(); });
    const cancel = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Отмена')!;
    act(() => { cancel.focus(); cancel.click(); });
    expect(document.activeElement).toBe(title);
  });

  it.each([['Отмена', true], ['Удалить', true], ['Отмена', false], ['Удалить', false]])('удаление заметки: «%s», автор печатал — %s', async (label, typing) => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.tabIndex = 0;
    document.body.appendChild(editor);
    const el = mount();
    const trash = el.querySelector<HTMLButtonElement>('[aria-label="Удалить заметку"]')!;
    (typing ? editor : trash).focus();
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => { trash.dispatchEvent(down); });
    expect(down.defaultPrevented).toBe(typing);
    act(() => trash.click());
    const answer = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find((b) => b.textContent === label)!;
    act(() => answer.focus());
    const kept = mockNotes;
    if (label === 'Удалить') mockNotes = [];
    try {
      await act(async () => answer.click());
      const active = document.activeElement;
      if (typing) expect(active).toBe(editor);
      else if (label === 'Отмена') expect(active).toBe(trash);
      else expect(active?.getAttribute('aria-label')).toBe('Добавить заметку');
    } finally { mockNotes = kept; }
  });

  it('правка закрылась из-за смены главы: фокус никуда не переводится', () => {
    const el = mount();
    act(() => { el.querySelector<HTMLButtonElement>('[aria-label="Редактировать заметку"]')!.click(); });
    act(() => root!.render(createElement(QueryClientProvider, { client: queryClient },
      createElement(RightPanel, { bookId: 'book-1', chapterId: 'chap-2', userId: 'user-1' }))));
    expect(document.activeElement).toBe(document.body);
  });

  it.each([['на экране', undefined, true], ['в шторке', 'true', false]])('форма открыта по Alt+N, панель %s', (_name, modal, returns) => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.tabIndex = 0;
    document.body.appendChild(editor);
    editor.focus();
    const el = document.createElement('div');
    if (modal) el.setAttribute('aria-modal', modal);
    document.body.appendChild(el);
    root = createRoot(el);
    act(() => root!.render(createElement(QueryClientProvider, { client: queryClient },
      createElement(RightPanel, { bookId: 'book-1', chapterId: 'chap-1', userId: 'user-1', noteRequest: 1 }))));
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Текст заметки');

    const cancel = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Отмена')!;
    act(() => { cancel.click(); });
    expect(document.activeElement === editor).toBe(returns);
  });
});

describe('RightPanel: недописанная заметка', () => {
  const field = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Текст заметки"]');
  const type = (value: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value);
    field()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const press = async (label: string) => {
    const button = [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label)!;
    await act(async () => { button.click(); });
  };
  const openChapter = (chapterId: string) => act(() => root!.render(
    createElement(QueryClientProvider, { client: queryClient }, createElement(RightPanel, { bookId: 'book-1', chapterId, userId: 'user-1' })),
  ));
  const reopen = () => { act(() => root!.unmount()); mount(); };

  it('остаётся за своей главой и туда же сохраняется', async () => {
    onAdd.mockReset().mockResolvedValue({ id: 'new' });
    mount();
    await press('Добавить заметку');
    type('Мысль о первой главе');
    openChapter('chap-2');
    expect(field()).toBeNull();
    openChapter('chap-1');
    expect(field()?.value).toBe('Мысль о первой главе');
    expect(document.activeElement).not.toBe(field());
    await press('Сохранить');
    expect(onAdd).toHaveBeenCalledWith('idea', 'Мысль о первой главе', undefined, undefined, 'chap-1');
    reopen();
    expect(field()).toBeNull();
  });

  it('переживает закрытие панели, пустая форма и «Отмена» — нет', async () => {
    mount();
    await press('Добавить заметку');
    type('Не дописал');
    reopen();
    expect(field()?.value).toBe('Не дописал');
    await press('Отмена');
    reopen();
    expect(field()).toBeNull();
    await press('Добавить заметку');
    reopen();
    expect(field()).toBeNull();
  });

  it('начатая правка заметки тоже на месте', async () => {
    mount();
    await press('Редактировать заметку');
    type('Заметка к главе, дополненная');
    openChapter('chap-2');
    expect(field()).toBeNull();
    reopen();
    expect(field()?.value).toBe('Заметка к главе, дополненная');
    await press('Отмена');
    expect(document.body.textContent).toContain('Заметка к главе');
  });

  it('Ctrl+Enter сохраняет, как и в разделе «Заметки»', async () => {
    onAdd.mockReset().mockResolvedValue({ id: 'new' });
    mount();
    await press('Добавить заметку');
    type('Мысль посреди сцены');
    const event = new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => { field()!.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(onAdd).toHaveBeenCalledWith('idea', 'Мысль посреди сцены', undefined, undefined, 'chap-1');
    expect(field()).toBeNull();
  });

  it.each(['Добавить заметку', 'Редактировать заметку'])('«%s»: пока запись идёт, дописать нельзя, иначе хвост пропал бы вместе с формой', async (open) => {
    mount();
    await press(open);
    type('Мысль');
    act(() => field()!.focus());
    await act(async () => { noteSaving.on = true; openChapter('chap-1'); });
    expect(field()!.readOnly).toBe(true);
    expect(document.activeElement).toBe(field());
    await act(async () => { noteSaving.on = false; openChapter('chap-1'); });
    expect(field()!.readOnly).toBe(false);
    await press('Отмена');
  });

  it('заметка не сохранилась: фокус снова на «Сохранить», Enter повторяет попытку', async () => {
    mount();
    await act(async () => { await new Promise((done) => { setTimeout(done, 40); }); });
    await press('Добавить заметку');
    type('Проверить переправу');
    const save = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Сохранить')!;
    save.focus();
    const saving = (on: boolean) => act(async () => { noteSaving.on = on; openChapter('chap-1'); });
    await saving(true);
    expect(save.disabled).toBe(true);
    // Браузер снимает фокус с отключённого сам, jsdom — нет.
    const elsewhere = document.body.appendChild(document.createElement('button'));
    elsewhere.focus();
    elsewhere.remove();
    expect(document.activeElement).toBe(document.body);
    await saving(false);
    expect(document.activeElement).toBe(save);
  });
});

describe('RightPanel: пока данные не пришли (B-53)', () => {
  it('не предлагает создать первого персонажа и не говорит, что их нет', () => {
    notArrived.characters = true;
    const el = mount();
    expect(el.textContent).not.toContain('Создать персонажа');
    expect(el.textContent).toContain('Добавить персонажа');
  });

  it('не говорит, что заметок для главы нет', () => {
    notArrived.notes = true;
    const el = mount({ chapterId: 'chap-2' });
    const tab = [...el.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Заметки'))!;
    act(() => tab.click());
    expect(el.textContent).not.toContain('Заметок для этой главы нет');
    expect(el.textContent).toContain('Загрузка…');
  });
});

describe('RightPanel: без сети и без кэша', () => {
  beforeEach(() => { notArrived.offline = true; });

  it('заметки: говорит, что нет сети, и даёт добавить новую', () => {
    notArrived.notes = true;
    const el = mount({ chapterId: 'chap-2' });
    const tab = [...el.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Заметки'))!;
    act(() => tab.click());
    expect(el.textContent).toContain('Нет сети');
    expect(el.textContent).not.toContain('Загрузка…');
    expect(el.textContent).not.toContain('Заметок для этой главы нет');
    expect(el.textContent).toContain('Добавить заметку');
  });

  it('персонажи: не уверяет, что в книге их нет', () => {
    notArrived.characters = true;
    const el = mount();
    expect(el.textContent).not.toContain('Создать персонажа');
    const add = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Добавить персонажа'))!;
    act(() => add.click());
    expect(document.body.textContent).toContain('Нет сети');
    expect(document.body.textContent).not.toContain('В книге пока нет персонажей');
  });
});

describe('RightPanel: вкладка «Другая глава»', () => {
  // В jsdom нет scrollIntoView, а кадр от прошлых тестов может дорисоваться уже здесь.
  beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });

  const tab = (el: HTMLElement) => [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === 'Другая глава');

  it('не появляется, пока в книге одна глава', () => {
    expect(tab(mount())).toBeUndefined();
  });

  it('показывает текст другой главы, не открывая её', async () => {
    chapterList.data = [...chapterList.data, { id: 'chap-2', title: 'Глава 2', position: 1, created_at: '2026-01-02' }];
    const el = mount();
    await act(async () => { tab(el)!.click(); await import('./OtherChapterPanel'); });
    await act(async () => {});
    expect(el.querySelector('#rp-panel-chapter')?.textContent).toContain('Чужой текст');
    expect(el.querySelector('#rp-panel-notes')).toBeNull();
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

describe('noteDeleteQuestion', () => {
  // Вопрос был один на все короткие заметки: промах по соседней карточке не заметить, а вернуть её нельзя.
  it('короткая заметка видна в вопросе целиком, переносы строк не растягивают окно', () => {
    expect(noteDeleteQuestion('  Маяк построил\n\nдед Анны. ')).toBe('Удалить заметку «Маяк построил дед Анны.»?\nЭто действие нельзя отменить.');
  });

  it('длинная обрезана по слову', () => {
    const text = 'Проверить имя капитана. '.repeat(20);
    const shown = noteDeleteQuestion(text).match(/«(.*)…»/)![1];
    expect(shown.length).toBeLessThanOrEqual(120);
    expect(text.startsWith(shown)).toBe(true);
    expect(text.slice(shown.length)).toMatch(/^[ .]/); // не посередине слова
    expect(noteDeleteQuestion('а'.repeat(500))).toContain(`«${'а'.repeat(120)}…»`);
  });

  it('пустая заметка — без пустых кавычек', () => {
    expect(noteDeleteQuestion(' ')).toBe('Удалить заметку?\nЭто действие нельзя отменить.');
  });
});

it('форма заметки открыта с клавиатуры: после «Отмена» фокус на кнопке «Добавить заметку» (B-70)', () => {
  const el = mount({ chapterId: 'chap-9' });
  const add = el.querySelector<HTMLButtonElement>('[aria-label="Добавить заметку"]')!;
  act(() => { add.focus(); add.click(); });
  const cancel = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Отмена')!;
  act(() => { cancel.focus(); cancel.click(); });
  expect(document.activeElement).toBe(add);
});

it.each([['панель на экране', true], ['панель открывается той же клавишей', false]])(
  'Alt+N ставит курсор в заметку до следующей буквы: %s', async (_name, openAtStart) => {
    const el = document.body.appendChild(document.createElement('div'));
    const text = document.body.appendChild(document.createElement('div'));
    text.tabIndex = 0;
    function Host() {
      const [open, setOpen] = useState(openAtStart);
      const openRightPanel = useCallback(() => setOpen(true), []);
      const { noteRequest, resetNoteRequest } = useKeyboardShortcuts({ isReal: true, setMode: () => {}, openRightPanel });
      return open ? createElement(RightPanel, { bookId: 'book-1', chapterId: 'chap-alt-n', userId: 'user-1', noteRequest, onNoteFormClose: resetNoteRequest }) : null;
    }
    root = createRoot(el);
    act(() => root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Host))));
    text.focus();

    // Без act, как в браузере: следующее нажатие приходит раньше отложенных задач React, но после микрозадач.
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    env.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      text.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyN', altKey: true, bubbles: true, cancelable: true }));
      for (let i = 0; i < 20; i++) await Promise.resolve();
      expect((document.activeElement as HTMLTextAreaElement).placeholder).toBe('Текст заметки…');
    } finally {
      env.IS_REACT_ACT_ENVIRONMENT = true;
    }
  });

// Форма уже открыта: монтировать нечего, и поле само фокус не получит.
describe('Alt+N, когда заметка уже начата', () => {
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  afterEach(() => { env.IS_REACT_ACT_ENVIRONMENT = true; });
  const field = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Текст заметки"]');
  const button = (label: string) => [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label)!;

  function open(chapterId: string, drawer = false) {
    const el = document.body.appendChild(document.createElement('div'));
    const text = document.body.appendChild(document.createElement('div'));
    text.setAttribute('contenteditable', 'true');
    text.tabIndex = 0;
    let setPanel!: (open: boolean) => void;
    function Host() {
      const [shown, setShown] = useState(!drawer);
      setPanel = setShown;
      const openRightPanel = useCallback(() => setShown(true), []);
      const { noteRequest, resetNoteRequest } = useKeyboardShortcuts({ isReal: true, setMode: () => {}, openRightPanel });
      const panelRef = useRef<HTMLDivElement>(null);
      // Как шторка в EditorHybrid: выехав, забирает фокус себе.
      useEffect(() => { if (drawer && shown) panelRef.current?.focus(); }, [shown]);
      return shown ? createElement('div', { ref: panelRef, tabIndex: -1, 'aria-modal': drawer ? 'true' : undefined },
        createElement(RightPanel, { bookId: 'book-1', chapterId, userId: 'user-1', noteRequest, onNoteFormClose: resetNoteRequest })) : null;
    }
    root = createRoot(el);
    act(() => root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Host))));
    text.focus();
    return { text, setPanel: (shown: boolean) => act(() => setPanel(shown)) };
  }
  const write = (value: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value);
    field()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  /** Нажатие из рукописи без act, как в браузере: следующая буква приходит после микрозадач, но раньше отложенных задач React. */
  async function altN(text: HTMLElement) {
    text.focus();
    env.IS_REACT_ACT_ENVIRONMENT = false;
    text.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyN', altKey: true, bubbles: true, cancelable: true }));
    for (let i = 0; i < 20; i++) await Promise.resolve();
    env.IS_REACT_ACT_ENVIRONMENT = true;
  }

  it('вернулся в текст и нажал снова', async () => {
    const { text } = open('chap-again');
    await altN(text);
    await altN(text);
    expect(document.activeElement).toBe(field());
    act(() => button('Отмена').click());
    expect(document.activeElement).toBe(text);
  });

  it('форму открыли кнопкой', async () => {
    const { text } = open('chap-plus');
    act(() => button('Добавить заметку').click());
    await altN(text);
    expect(document.activeElement).toBe(field());
  });

  it('шторка закрыта с недописанной заметкой: курсор в конце написанного', async () => {
    const { text, setPanel } = open('chap-drawer', true);
    await altN(text);
    write('Проверить');
    setPanel(false);
    await altN(text);
    expect(document.activeElement).toBe(field());
    expect(field()!.selectionStart).toBe('Проверить'.length);
  });

  it('открыта вкладка «Версии»', async () => {
    const { text } = open('chap-tab');
    await altN(text);
    write('Проверить');
    act(() => button('Версии').click());
    expect(field()).toBeNull();
    await altN(text);
    expect(document.activeElement).toBe(field());
  });
});
