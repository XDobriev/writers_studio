// @vitest-environment jsdom
// Обычный браузер: без IndexedDB подпись была бы «Только в этой вкладке» (L-32).
import 'fake-indexeddb/auto';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character } from '../lib/characters';
import type { InviteRole } from '../lib/collaborators';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const onCreate = vi.fn();
const onUpdate = vi.fn();
const loadChapterTexts = vi.fn().mockResolvedValue([]);
const relationsProps = vi.fn();
const emptyMatchable: never[] = [];
const emptyChapterTexts: string[] = [];
const noopRefetch = vi.fn();
let collaborations: Record<string, InviteRole> = {};
let bookOwner = 'someone-else';
let characters: Character[] = [];
let isMobile = false;

vi.mock('../lib/supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn(), storagePathFromPublicUrl: vi.fn() }));
vi.mock('../lib/crossrefs', () => ({ listMatchableCharacters: vi.fn().mockResolvedValue([]), loadChapterTexts }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'me' }, isOfflineSession: false }), useIsOfflineSession: () => false }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile }) }));
vi.mock('../lib/queries', () => ({
  useBook: () => ({ data: { id: 'book-1', user_id: bookOwner, title: 'Книга' } }),
  useCharacters: () => ({ data: characters, error: null, fetchNextPage: vi.fn(), hasNextPage: false, isFetching: false, isFetchNextPageError: false, refetch: vi.fn() }),
  useRelationships: () => ({ data: [], error: null }),
  useCharacterSearch: () => ({ data: undefined }),
  useMyCollaborations: () => ({ data: collaborations }),
  useChapterCharacters: () => ({ data: [], isLoading: false }),
  useMatchableCharacters: () => ({ data: emptyMatchable, isError: false, refetch: noopRefetch }),
  useChapterTexts: () => ({ data: emptyChapterTexts, isError: false, refetch: noopRefetch }),
}));
vi.mock('../lib/useBookEntitlements', () => ({ useBookEntitlements: () => ({ limits: { maxCharacters: 100 }, ownerPlan: undefined }) }));
vi.mock('../lib/useCharacterMutations', () => ({
  useCharacterMutations: () => ({ onCreate, onUpdate, onDeleteConfirmed: vi.fn(), patchLocal: vi.fn() }),
}));
vi.mock('../components/Chrome', () => ({
  Sidebar: () => null,
  WithMode: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('../components/MobileSidebarDrawer', () => ({ MobileSidebarDrawer: () => null }));
vi.mock('../components/UpgradePrompt', () => ({ UpgradePrompt: () => null }));
vi.mock('../components/CharacterRelationsBlock', () => ({
  CharacterRelationshipsSection: (props: { readOnly?: boolean }) => { relationsProps(props); return null; },
}));
// В jsdom нет размеров: виртуальный список отдаёт все ряды.
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 100,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * 100 })),
  }),
}));

const { default: Characters } = await import('./Characters');
const { offlineCharacters } = await import('../lib/offlineEntities');
const { removeOutboxItem } = await import('../lib/offlineStore');

const mira: Character = {
  id: 'c1', book_id: 'book-1', user_id: 'someone-else', name: 'Мира Ветрова', role: 'protagonist', position: 0,
  created_at: '2026-01-01', updated_at: '2026-01-01', avatar_url: 'https://example.test/a.png', aliases: ['Мирочка'], quote: 'Домой',
  age: null, appearance: 'Рыжая', personality: '', interior_life: '', exterior_life: '', gap: '', backstory: '', notes: '',
};

let root: Root | null = null;
let el: HTMLDivElement;

async function open(search = '') {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => {
    root!.render(createElement(MemoryRouter, { initialEntries: [`/books/book-1/characters${search}`] },
      createElement(Routes, null, createElement(Route, { path: '/books/:id/characters', element: createElement(Characters) }))));
  });
}

const labelled = (label: string) => el.querySelector(`[aria-label="${label}"]`);
const buttonByText = (text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);

beforeAll(() => {
  class Observer { observe() {} disconnect() {} unobserve() {} }
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal('IntersectionObserver', Observer);
});
beforeEach(() => {
  collaborations = { 'book-1': 'viewer' };
  bookOwner = 'someone-else';
  characters = [mira];
  isMobile = false;
  vi.clearAllMocks();
});
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; });

describe('персонажи у соавтора-читателя', () => {
  it('в картотеке нельзя создать и удалить персонажа', async () => {
    await open();
    expect(el.textContent).toContain('Мира Ветрова');
    expect(el.textContent).toContain('Только чтение');
    expect(labelled('Новый персонаж')).toBeNull();
    expect(buttonByText('Добавить')).toBeUndefined();
    expect(labelled('Удалить персонажа')).toBeNull();
  });

  it('в пустой картотеке нет кнопки создания', async () => {
    characters = [];
    await open();
    expect(el.textContent).toContain('Картотека пуста');
    expect(buttonByText('Создать персонажа')).toBeUndefined();
  });

  it('ссылка ?create=true ничего не создаёт', async () => {
    await open('?create=true');
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('карточка читается, но не правится', async () => {
    await open('?character=c1');
    expect((labelled('Имя персонажа') as HTMLTextAreaElement).readOnly).toBe(true);
    const fields = [...el.querySelectorAll('textarea')];
    expect(fields.length).toBeGreaterThan(0);
    expect(fields.every((f) => f.readOnly)).toBe(true);
    expect(el.textContent).toContain('Мирочка');
    expect(el.textContent).toContain('Домой');
    expect(el.querySelector('input[type="file"]')).toBeNull();
    expect(labelled('Сменить портрет')).toBeNull();
    expect(labelled('Удалить портрет')).toBeNull();
    expect(labelled('Псевдонимы персонажа')).toBeNull();
    expect(labelled('Удалить псевдоним Мирочка')).toBeNull();
    expect(el.querySelector('[aria-label^="Цитата:"]')).toBeNull();
    expect(buttonByText('найти в тексте')).toBeUndefined();
    expect(buttonByText('Удалить персонажа')).toBeUndefined();
    expect([...el.querySelectorAll('button.chip')]).toHaveLength(0);
    expect(el.querySelector('.name-forms')).toBeNull();
    expect(loadChapterTexts).not.toHaveBeenCalled();
    expect(relationsProps.mock.lastCall![0].readOnly).toBe(true);
  });
});

describe('персонажи у того, кто может править', () => {
  it.each([
    ['владелец', 'me', {}],
    ['соавтор-редактор', 'someone-else', { 'book-1': 'editor' }],
  ] as const)('%s видит всё управление', async (_, owner, roles) => {
    bookOwner = owner;
    collaborations = roles;
    await open('?character=c1');
    expect(el.textContent).not.toContain('Только чтение');
    expect((labelled('Имя персонажа') as HTMLTextAreaElement).readOnly).toBe(false);
    expect(el.querySelector('input[type="file"]')).not.toBeNull();
    expect(labelled('Псевдонимы персонажа')).not.toBeNull();
    expect(buttonByText('найти в тексте')).toBeDefined();
    expect(buttonByText('Удалить персонажа')).toBeDefined();
    expect(relationsProps.mock.lastCall![0].readOnly).toBe(false);
  });
});

describe('статус сохранения персонажа', () => {
  // Рядом с названием раздела подписи не хватало места: шапка становилась двухэтажной, текст уезжал из-под пальцев.
  it('на телефоне встаёт на место названия раздела', async () => {
    isMobile = true;
    bookOwner = 'me';
    collaborations = {};
    onUpdate.mockResolvedValue({ offline: false });
    await open('?character=c1');
    const title = () => el.querySelector('.collection-toolbar__title')!.textContent;
    expect(title()).toBe('Персонажи');
    const input = labelled('Имя персонажа') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Мира');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(title()).toBe('Сохранение…');
    expect(el.querySelector('.tb')!.textContent).toBe('Сохранение…');
  });

  it('«Сохранено локально» сменяется на «Сохранено», когда очередь отправлена', async () => {
    bookOwner = 'me';
    collaborations = {};
    onUpdate.mockImplementation(async (id: string) => {
      await offlineCharacters.queueUpdate('book-1', id, { patch: { name: 'Мира' } });
      return { offline: true };
    });
    await open('?character=c1');
    const input = labelled('Имя персонажа') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Мира');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // Изменения React видны только после выхода из act, поэтому ждём короткими шагами (debounce 700 мс).
    for (let i = 0; i < 100 && !el.textContent!.includes('Сохранено локально'); i++) {
      await act(() => new Promise((r) => setTimeout(r, 50)));
    }
    expect(el.textContent).toContain('Сохранено локально');

    await act(() => removeOutboxItem(offlineCharacters.key('c1')));
    await act(() => new Promise((r) => setTimeout(r, 20)));

    expect(el.textContent).not.toContain('Сохранено локально');
    expect(el.textContent).toContain('Сохранено');
  });
});
