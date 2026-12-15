// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { listCharactersPage, listChapterMembers } = vi.hoisted(() => ({
  listCharactersPage: vi.fn(async () => []),
  listChapterMembers: vi.fn(async () => []),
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

import { DemoCastContext, demoCharacters, demoMembers, type DemoCast } from './demoCast';
import { useChapterMembers, useCharacters } from './queries';
import { CharacterHoverCard } from '../components/CharacterHoverCard';

const characters = demoCharacters('book-1', 'user-1');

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
});

describe('карточка героя в демо', () => {
  it('сначала закрывается, потом открывает окно о разделе и не меняет адрес', async () => {
    const order: string[] = [];
    const openSection = vi.fn(() => { order.push('open'); });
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

    expect(order).toEqual(['leave', 'open']);
    expect(path).toBe('/demo');
  });
});
