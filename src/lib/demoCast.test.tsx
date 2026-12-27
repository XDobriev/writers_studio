// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { listCharactersPage, listChapterMembers, listRelationships, listLocations } = vi.hoisted(() => ({
  listCharactersPage: vi.fn(async () => []),
  listChapterMembers: vi.fn(async () => []),
  listRelationships: vi.fn(async () => []),
  listLocations: vi.fn(async () => []),
}));

vi.mock('./supabase', () => ({ supabase: {}, storagePathFromPublicUrl: vi.fn() }));
vi.mock('./characters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./characters')>()),
  listCharactersPage,
}));
vi.mock('./crossrefs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./crossrefs')>()),
  listChapterMembers,
}));
vi.mock('./relationships', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./relationships')>()),
  listRelationships,
}));
vi.mock('./locations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./locations')>()),
  listLocations,
}));

import {
  DemoCastContext,
  demoCharacters,
  demoConnections,
  demoLocations,
  demoMembers,
  demoRelationships,
  type DemoCast,
} from './demoCast';
import { useChapterMembers, useCharacters, useLocations, useRelationships } from './queries';
import { CharacterHoverCard } from '../components/CharacterHoverCard';
import { LocationHoverCard } from '../components/LocationHoverCard';
import { DemoCharactersView, DemoMapView } from '../components/DemoWorldViews';

if (!window.matchMedia) {
  window.matchMedia = () => ({
    matches: false,
    media: '',
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }) as MediaQueryList;
}

const characters = demoCharacters('book-1', 'user-1');
const relationships = demoRelationships('book-1', 'user-1', characters);
const locations = demoLocations('book-1', 'user-1');
const connections = demoConnections('book-1', 'user-1', locations);

let root: Root | null = null;
let host: HTMLDivElement;

async function render(node: ReactNode, cast: DemoCast) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      createElement(QueryClientProvider, { client: new QueryClient() },
        createElement(MemoryRouter, { initialEntries: ['/demo'] },
          createElement(DemoCastContext.Provider, { value: cast }, node))),
    );
  });
}

afterEach(() => {
  if (root) { act(() => root!.unmount()); host.remove(); root = null; }
  vi.clearAllMocks();
});

const cast = (patch: Partial<DemoCast> = {}): DemoCast => ({
  characters,
  relationships,
  locations,
  membersOf: () => [],
  openSection: vi.fn(),
  ...patch,
});

describe('demoCharacters', () => {
  it('даёт героям постоянные id формата UUID', () => {
    expect(characters.map((c) => c.id)).toEqual(demoCharacters('book-1', 'user-1').map((c) => c.id));
    for (const c of characters) expect(c.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(new Set(characters.map((c) => c.id)).size).toBe(3);
  });
});

describe('demoMembers', () => {
  it('находит героя в тексте главы и отмечает его фокальным', () => {
    const members = demoMembers(characters, '<p>Иней Ворон молчала.</p>');
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ is_pov: true, auto_detected: true, manually_added: false });
    expect(members[0].characters?.name).toBe('Иней Ворон');
  });

  it('в пустой главе героев нет', () => {
    expect(demoMembers(characters, '<p></p>')).toEqual([]);
  });
});

describe('хуки внутри демо', () => {
  it('useCharacters отдаёт учебных героев без запроса', async () => {
    let seen: ReturnType<typeof useCharacters> | null = null;
    function Probe() { seen = useCharacters('book-1'); return null; }
    await render(createElement(Probe), cast());

    expect(seen!.data).toBe(characters);
    expect(seen!.hasNextPage).toBe(false);
    expect(seen).toMatchObject({ isPending: false, isSuccess: true, status: 'success' });
    expect(listCharactersPage).not.toHaveBeenCalled();
  });

  it('useChapterMembers отдаёт героев главы без запроса', async () => {
    const rows = demoMembers(characters, '<p>Иней Ворон молчала.</p>');
    const membersOf = vi.fn(() => rows);
    let seen: ReturnType<typeof useChapterMembers> | null = null;
    function Probe() { seen = useChapterMembers('chapter-1'); return null; }
    await render(createElement(Probe), cast({ membersOf }));

    expect(membersOf).toHaveBeenCalledWith('chapter-1');
    expect(seen!.data).toBe(rows);
    expect(seen).toMatchObject({ isPending: false, isSuccess: true, status: 'success' });
    expect(listChapterMembers).not.toHaveBeenCalled();
  });

  it('useRelationships и useLocations отдают демо-данные без запроса в БД', async () => {
    let seenRels: ReturnType<typeof useRelationships> | null = null;
    let seenLocs: ReturnType<typeof useLocations> | null = null;
    function Probe() {
      seenRels = useRelationships('book-1');
      seenLocs = useLocations('book-1');
      return null;
    }
    await render(createElement(Probe), cast());

    expect(seenRels!.data).toBe(relationships);
    expect(seenLocs!.data).toBe(locations);
    expect(listRelationships).not.toHaveBeenCalled();
    expect(listLocations).not.toHaveBeenCalled();
  });
});

describe('карточка героя в демо', () => {
  it('сначала закрывается, потом передаёт путь к карточке героя и не меняет адрес напрямую', async () => {
    const order: string[] = [];
    const openSection = vi.fn((p?: string) => { order.push(`open:${p ?? ''}`); });
    const onMouseLeave = vi.fn(() => { order.push('leave'); });
    let path = '';
    function Path() { path = useLocation().pathname; return null; }
    await render([
      createElement(Path, { key: 'path' }),
      createElement(CharacterHoverCard, {
        key: 'card',
        state: { character: characters[0], x: 100, y: 100 },
        bookId: 'book-1',
        onMouseEnter: vi.fn(),
        onMouseLeave,
      }),
    ], cast({ openSection }));

    act(() => { document.body.querySelector<HTMLButtonElement>('.ym-hide-content button')!.click(); });

    expect(order).toEqual(['leave', `open:/books/book-1/characters?char=${characters[0].id}`]);
    expect(path).toBe('/demo');
  });

  it('DemoCharactersView показывает заполненный профиль и отношения в режиме чтения', async () => {
    const onSelectTab = vi.fn();
    const onSelectChar = vi.fn();
    await render(
      createElement(DemoCharactersView, {
        characters,
        relationships,
        chaptersByCharacter: new Map(),
        activeCharId: characters[0].id,
        activeTab: 'info',
        onSelectChar,
        onSelectTab,
        onOpenChapter: vi.fn(),
        onBackToEditor: vi.fn(),
        onOpenMap: vi.fn(),
      }),
      cast(),
    );

    expect(host.textContent).toContain('Иней Ворон');
    expect(host.textContent).toContain('Картограф ордена Тереи');
    expect(host.textContent).toContain('Режим чтения');
    expect(host.querySelector('a[href="/login?tab=signup"]')).not.toBeNull();

    const relTab = host.querySelector<HTMLButtonElement>('#demo-char-tab-relationships')!;
    act(() => { relTab.click(); });
    expect(onSelectTab).toHaveBeenCalledWith('relationships');
  });

  it('DemoCharactersView на вкладке отношений показывает связи героя и граф', async () => {
    await render(
      createElement(DemoCharactersView, {
        characters,
        relationships,
        chaptersByCharacter: new Map(),
        activeCharId: characters[0].id,
        activeTab: 'relationships',
        onSelectChar: vi.fn(),
        onSelectTab: vi.fn(),
        onOpenChapter: vi.fn(),
        onBackToEditor: vi.fn(),
        onOpenMap: vi.fn(),
      }),
      cast(),
    );

    expect(host.textContent).toContain('Наставник');
    expect(host.textContent).toContain('Проводник');
    expect(host.querySelector('svg[aria-label="Связи персонажа"]')).not.toBeNull();
  });

  it('DemoMapView показывает карту в режиме чтения без кнопок редактирования', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }); // в jsdom его нет
    await render(
      createElement(DemoMapView, {
        locations,
        connections,
        chaptersByLocation: new Map(),
        initialLocationId: locations[0].id,
        onOpenChapter: vi.fn(),
        onBackToEditor: vi.fn(),
        onOpenCharacters: vi.fn(),
      }),
      cast(),
    );

    expect(host.textContent).toContain('Терея');
    expect(host.textContent).toContain('Столица ордена картографов');
    expect(host.querySelector('.map-loclist__add')).toBeNull();
    expect(host.querySelector('input[aria-label="Название локации"]')).toBeNull();
    // Линию связи в режиме чтения открыть нечем, курсор-«рука» обещал бы обратное.
    const lines = Array.from(host.querySelectorAll<SVGGElement>('g[data-conn-id]'));
    expect(lines.length).toBe(connections.length);
    for (const line of lines) expect(line.style.cursor).toBe('default');
  });

  it('LocationHoverCard в демо открывает карту через demo.openSection и не уводит на /books', async () => {
    const openSection = vi.fn();
    const onMouseLeave = vi.fn();
    let path = '';
    function Path() { path = useLocation().pathname; return null; }
    await render([
      createElement(Path, { key: 'path' }),
      createElement(LocationHoverCard, {
        key: 'loc',
        state: { location: locations[0], x: 100, y: 100 },
        bookId: 'book-1',
        onMouseEnter: vi.fn(),
        onMouseLeave,
      }),
    ], cast({ openSection }));

    act(() => { document.body.querySelector<HTMLButtonElement>('.loc-card__open')!.click(); });

    expect(onMouseLeave).toHaveBeenCalled();
    expect(openSection).toHaveBeenCalledWith(`/books/book-1/map?loc=${locations[0].id}`);
    expect(path).toBe('/demo');
  });
});
