// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { listCharactersPage, listChapterMembers, listRelationships, listRelationshipEvents, listLocations } = vi.hoisted(() => ({
  listRelationshipEvents: vi.fn(async () => []),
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
  listRelationshipEvents,
}));
vi.mock('./locations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./locations')>()),
  listLocations,
}));

import { DemoCastContext, type DemoCast } from './demoCast';
import {
  DEMO_ARTICLES, DEMO_CHAPTERS, DEMO_NOTES, DEMO_RELATIONSHIPS, DEMO_TIMELINE, demoCharacters, demoChapterId, demoConnections, demoLocations, demoMembers,
  demoRelationshipEvents, demoRelationships,
} from './demoBook';
import { chapterRelationPairs } from './chapterRelations';
import { useRelationshipHistory } from './useRelationshipHistory';
import { useNoteMutations } from './useNoteMutations';
import {
  useArticles, useChapterContent, useChapterMembers, useChapters, useCharacters, useLocations, useNotes, useRelationships, useTimelineEvents,
} from './queries';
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
const relationshipEvents = demoRelationshipEvents(relationships, characters);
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
  relationshipEvents,
  chapters: DEMO_CHAPTERS,
  locations,
  notes: DEMO_NOTES,
  noteActions: { add: vi.fn(), update: vi.fn(), remove: vi.fn() },
  timelineEvents: DEMO_TIMELINE,
  articles: DEMO_ARTICLES,
  membersOf: () => [],
  textOf: (id) => `<p>${id}</p>`,
  onCharacterOpen: vi.fn(),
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

  it('заметки, хронология и статьи — из учебной книги; заметка посетителя уходит только в демо', async () => {
    let seen: { notes: unknown; events: unknown; articles: unknown } | null = null;
    let edit: ReturnType<typeof useNoteMutations> | null = null;
    function Probe() {
      seen = { notes: useNotes('book-1').data, events: useTimelineEvents('book-1').data, articles: useArticles('book-1').data };
      edit = useNoteMutations({ bookId: 'book-1', userId: undefined, setError: vi.fn(), clearFailure: vi.fn() });
      return null;
    }
    const demo = cast();
    await render(createElement(Probe), demo);
    expect(seen).toEqual({ notes: DEMO_NOTES, events: DEMO_TIMELINE, articles: DEMO_ARTICLES });

    await act(async () => { await edit!.onAdd('question', '  Проверить печать  ', undefined, undefined, 'chapter-1'); });
    expect(demo.noteActions.add).toHaveBeenCalledWith({ kind: 'question', text: 'Проверить печать', label: undefined, chapterId: 'chapter-1' });
    await act(async () => { await edit!.onAdd('question', '   '); });
    expect(demo.noteActions.add).toHaveBeenCalledOnce();
    act(() => edit!.onDelete('n1'));
    expect(demo.noteActions.remove).toHaveBeenCalledWith('n1');
  });
});

describe('история отношений в демо', () => {
  const inChapter = (num: number) => chapterRelationPairs(
    characters.map((c) => c.id), relationships, relationshipEvents, DEMO_CHAPTERS, demoChapterId(num),
  ).map((p) => [p.labelFirst, p.labelSecond, p.isSecret]);

  it('состояние Иней и Лето в каждой главе — как на лендинге', () => {
    const lettersOf = (num: number) => inChapter(num)[1];
    expect(lettersOf(1)).toEqual(['Незнакомец', 'Незнакомка', false]);
    expect(lettersOf(3)).toEqual(['Проводник', 'Заказчица', false]);
    expect(lettersOf(4)).toEqual(['Проводник', 'Заказчица', false]);
    expect(lettersOf(5)).toEqual(['Спутник', 'Попутчица', true]);
    expect(lettersOf(6)).toEqual(['Единственный свидетель', 'Попутчица', false]);
  });

  it('хуки отдают историю, главы и текст без запросов', async () => {
    let history: unknown; let chapters: unknown; let text: unknown;
    function Probe() {
      history = useRelationshipHistory('book-1', 'user-1', true).data;
      chapters = useChapters('book-1').data;
      text = useChapterContent('chapter-1', 'book-1').data?.content;
      return null;
    }
    await render(createElement(Probe), cast());
    expect(history).toBe(relationshipEvents);
    expect(chapters).toBe(DEMO_CHAPTERS);
    expect(text).toBe('<p>chapter-1</p>');
    expect(listRelationshipEvents).not.toHaveBeenCalled();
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

  const charactersView = (patch: Partial<Parameters<typeof DemoCharactersView>[0]>) => createElement(DemoCharactersView, {
    characters,
    relationships,
    events: relationshipEvents,
    chapters: DEMO_CHAPTERS,
    chaptersByCharacter: new Map(),
    target: { view: 'characters', charId: characters[0].id, tab: 'info' },
    onOpen: vi.fn(),
    onCharacterPress: vi.fn(),
    onOpenChapter: vi.fn(),
    ...patch,
  });

  it('DemoCharactersView показывает заполненный профиль и переходит к отношениям', async () => {
    const onOpen = vi.fn();
    await render(charactersView({ onOpen }), cast());

    expect(host.textContent).toContain('Иней Ворон');
    expect(host.textContent).toContain('Картограф ордена Тереи');
    expect(host.querySelector('a[href="/login?tab=signup"]')).not.toBeNull();

    act(() => { host.querySelector<HTMLButtonElement>('#demo-char-tab-relationships')!.click(); });
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ view: 'characters', tab: 'relationships', charId: characters[0].id }));
  });

  it('история пары открыта по ссылке: главы, причины и переход в главу, правок нет', async () => {
    const onOpen = vi.fn();
    const onOpenChapter = vi.fn();
    const target = {
      view: 'characters' as const, charId: characters[0].id, tab: 'relationships' as const,
      relationId: DEMO_RELATIONSHIPS[1].id, at: demoChapterId(5),
    };
    await render(charactersView({ target, onOpen, onOpenChapter }), cast());

    expect(host.querySelector('svg[aria-label="Связи персонажа"]')).not.toBeNull();
    const history = host.querySelector<HTMLElement>('[aria-label="История отношений"]')!;
    expect(history.querySelectorAll('.rel-timeline > li')).toHaveLength(3);
    expect(history.textContent).toContain('Она скрывает от него приписку на третьей карте.');
    expect(host.textContent).not.toMatch(/Добавить изменение|Исправить|Добавить связь/);

    act(() => { history.querySelectorAll<HTMLButtonElement>('.rel-chapter-link')[2].click(); });
    expect(onOpenChapter).toHaveBeenCalledWith(demoChapterId(6));
    act(() => { history.querySelector<HTMLButtonElement>('[aria-label="Закрыть историю"]')!.click(); });
    expect(onOpen).toHaveBeenCalledWith({ ...target, relationId: null });
  });

  it('DemoMapView показывает карту в режиме чтения без кнопок редактирования', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }); // в jsdom его нет
    await render(
      createElement(DemoMapView, {
        locations,
        connections,
        chaptersByLocation: new Map(),
        target: { view: 'map', locId: locations[0].id },
        onOpen: vi.fn(),
        onOpenChapter: vi.fn(),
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
