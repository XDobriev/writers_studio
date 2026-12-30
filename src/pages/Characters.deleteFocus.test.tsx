// @vitest-environment jsdom
// Героя удалили: фокус остаётся в картотеке, а не пропадает вместе с карточкой.
import 'fake-indexeddb/auto';
import { act, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Hero = { id: string; name: string };
const store = vi.hoisted(() => ({ heroes: [] as { id: string; name: string }[], relations: [] as { id: string; char_a_id: string; char_b_id: string }[], notify: () => {}, answer: () => {} }));
vi.mock('../lib/supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn(), storagePathFromPublicUrl: vi.fn() }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'me' }, isOfflineSession: false }), useIsOfflineSession: () => false }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/queries', () => ({
  useBook: () => ({ data: { id: 'b1', user_id: 'me', title: 'Книга' } }),
  useCharacters: () => ({
    data: useSyncExternalStore((cb) => { store.notify = cb; return () => {}; }, () => store.heroes),
    error: null, fetchNextPage: vi.fn(), hasNextPage: false, isFetching: false, isFetchNextPageError: false, refetch: vi.fn(),
  }),
  useRelationships: () => ({ data: store.relations, error: null }),
  useCharacterSearch: () => ({ data: undefined }),
  useMyCollaborations: () => ({ data: {} }),
}));
vi.mock('../lib/useBookEntitlements', () => ({ useBookEntitlements: () => ({ limits: { maxCharacters: 100 }, ownerPlan: undefined }) }));
// Как в приложении: карточка исчезает сразу, окно закрывается после ответа сервера.
vi.mock('../lib/useCharacterMutations', () => ({
  useCharacterMutations: ({ onDeleted }: { onDeleted: (rest: Hero[], id: string) => void }) => ({
    onCreate: vi.fn(), onUpdate: vi.fn(), patchLocal: vi.fn(),
    onDeleteConfirmed: async (id: string) => {
      store.heroes = store.heroes.filter((h) => h.id !== id);
      store.notify();
      await new Promise<void>((done) => { store.answer = done; });
      onDeleted(store.heroes, id);
    },
  }),
}));
vi.mock('../components/Chrome', () => ({ Sidebar: () => null, WithMode: ({ children }: { children: ReactNode }) => children }));
vi.mock('../components/MobileSidebarDrawer', () => ({ MobileSidebarDrawer: () => null }));
vi.mock('../components/UpgradePrompt', () => ({ UpgradePrompt: () => null }));
vi.mock('../components/CharacterHeroBlock', () => ({ CharacterHeroBlock: () => null }));
vi.mock('../components/CharacterRelationsBlock', () => ({ CharacterRelationshipsSection: () => null }));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 100,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * 100 })),
  }),
}));

import Characters from './Characters';

let root: Root;
let host: HTMLElement;
beforeAll(() => {
  class Observer { observe() {} disconnect() {} unobserve() {} }
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal('IntersectionObserver', Observer);
});
beforeEach(() => {
  store.relations = [];
  store.heroes = ['Анна', 'Марк'].map((name, position) => ({
    id: `c${position}`, book_id: 'b1', user_id: 'me', name, role: 'minor', position, avatar_url: null, aliases: [], quote: '', age: null,
    appearance: '', personality: '', interior_life: '', exterior_life: '', gap: '', backstory: '', notes: '', created_at: '', updated_at: '',
  }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const mount = async (search = '') => {
  await act(async () => root.render(
    <MemoryRouter initialEntries={[`/books/b1/characters${search}`]}>
      <Routes><Route path="/books/:id/characters" element={<Characters />} /></Routes>
    </MemoryRouter>,
  ));
};
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const click = async (el: HTMLElement) => { act(() => { el.focus(); el.click(); }); await settle(); };
const dialog = () => document.querySelector('[role="alertdialog"]');
const confirm = () => click([...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Удалить')!);
const answer = async () => { store.answer(); await settle(); };
const focused = () => document.activeElement as HTMLElement;

it('картотека: пока сервер отвечает, фокус в окне; потом на соседнем герое, после последнего — на «Новый персонаж»', async () => {
  await mount();
  await click(host.querySelector<HTMLElement>('[aria-label="Удалить персонажа"]')!);
  await confirm();
  expect(host.querySelectorAll('.char-card')).toHaveLength(1);
  expect(dialog()!.contains(focused())).toBe(true);
  await answer();
  expect(focused().className).toBe('char-card');
  expect(focused().textContent).toContain('Марк');
  await click(host.querySelector<HTMLElement>('[aria-label="Удалить персонажа"]')!);
  await confirm();
  await answer();
  expect(focused().getAttribute('aria-label')).toBe('Новый персонаж');
});

it('карточка героя: после удаления открыт следующий, фокус на «Сетка»', async () => {
  await mount('?character=c0');
  await click([...host.querySelectorAll('button')].find((b) => b.textContent === 'Удалить персонажа')!);
  await confirm();
  await answer();
  expect(host.textContent).toContain('Марк');
  expect(focused().textContent?.trim()).toBe('Сетка');
});

it('никого не нашлось: после «Сбросить фильтры» фокус на «все»', async () => {
  await mount();
  const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text)!;
  await click(button('гл.'));
  expect(host.querySelectorAll('.char-card')).toHaveLength(0);
  await click(button('Сбросить фильтры'));
  expect(host.querySelectorAll('.char-card')).toHaveLength(2);
  expect(focused()).toBe(button('все'));
});

describe('вопрос об удалении героя', () => {
  const ask = async (n: number) => {
    await click(host.querySelectorAll<HTMLElement>('[aria-label="Удалить персонажа"]')[n]);
    return dialog()!.querySelector('p')!.textContent!;
  };

  it('тёзки с одной ролью: номер в вопросе тот же, что на карточке', async () => {
    store.heroes = store.heroes.map((h) => ({ ...h, name: 'Мира' }));
    await mount();
    const roles = [...host.querySelectorAll('.char-card__role')].map((n) => n.textContent);
    expect(roles[0]).not.toBe(roles[1]);
    expect(await ask(1)).toContain(`«Мира · ${roles[1]}»`);
  });

  it('предупреждает о связях, которые сотрутся вместе с героем, и молчит, если их нет', async () => {
    store.relations = [{ id: 'r', char_a_id: 'c1', char_b_id: 'x' }, { id: 'q', char_a_id: 'x', char_b_id: 'c1' }];
    await mount();
    expect(await ask(1)).toContain('Связи с другими героями (2)');
    await click([...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Отмена')!);
    expect(await ask(0)).not.toContain('Связи');
  });
});
