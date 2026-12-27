// @vitest-environment jsdom
// Пока данные не пришли, ни один раздел не пишет, что их нет (B-53).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { IsRestoringProvider, onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';

const listChapterCharacters = vi.fn();
const listVersions = vi.fn();
vi.mock('../lib/crossrefs', async (original) => ({
  ...(await original<typeof import('../lib/crossrefs')>()),
  listChapterCharacters: (...args: unknown[]) => listChapterCharacters(...args),
}));
vi.mock('../lib/versions', async (original) => ({
  ...(await original<typeof import('../lib/versions')>()),
  listVersions: (...args: unknown[]) => listVersions(...args),
}));
vi.mock('../lib/useBookEntitlements', () => ({ useBookEntitlements: () => ({ ownerPlan: null }) }));
vi.mock('../lib/useUserDisplay', () => ({ useUserDisplay: () => ({ isPro: false }) }));
vi.mock('../lib/useVersionMutations', () => ({ useVersionMutations: () => ({ createNamed: vi.fn(), remove: vi.fn() }) }));

import { CharacterChaptersTab } from './CharacterChaptersTab';
import { VersionsPanel } from './VersionsPanel';
import { ActivityHeatmap } from './ActivityHeatmap';
import { computeActivityData } from '../lib/activity';
import { StatusBar } from './StatusBar';
import { QUERY_KEYS } from '../lib/queries';

globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

let root: Root;
let host: HTMLDivElement;
let client: QueryClient;

/** restoring — кэш ещё читается с устройства: запросы не идут, но и данных нет. */
function mount(ui: ReactElement, restoring = false) {
  act(() => root.render(
    createElement(QueryClientProvider, { client },
      createElement(IsRestoringProvider, { value: restoring }, ui)),
  ));
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

const chaptersTab = createElement(CharacterChaptersTab, { characterId: 'h1', characterIndex: 0, onNavigate: () => {} });
const versionsPanel = createElement(VersionsPanel, { chapterId: 'c1', bookId: 'b1', userId: 'me', currentContent: '', isPro: true });

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  listChapterCharacters.mockReset().mockResolvedValue([]);
  listVersions.mockReset().mockResolvedValue([]);
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); client.clear(); onlineManager.setOnline(true); });

describe('вкладка «Главы» в карточке героя', () => {
  it('пока кэш восстанавливается, не говорит «не упомянут»', () => {
    mount(chaptersTab, true);
    expect(host.textContent).toBe('Загрузка…');
  });

  it('пустой ответ из кэша перепроверяется: до нового ответа — «Загрузка…»', async () => {
    client.setQueryData(QUERY_KEYS.chapterCharacters('h1'), [], { updatedAt: 1 });
    let answer = (_rows: unknown[]) => {};
    listChapterCharacters.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    mount(chaptersTab);
    expect(host.textContent).toBe('Загрузка…');

    await act(async () => { answer([]); });
    await settle();
    expect(host.textContent).toContain('ещё не упомянут');
  });
});

describe('панель версий', () => {
  it('пока кэш восстанавливается, не говорит «Нет сохранённых копий»', () => {
    mount(versionsPanel, true);
    expect(host.textContent).not.toContain('Нет сохранённых копий');
    expect(host.textContent).toContain('Загрузка…');
  });

  it('когда ответ пришёл пустым, говорит об этом', async () => {
    mount(versionsPanel);
    await settle();
    expect(host.textContent).toContain('Нет сохранённых копий');
  });
});

describe('цифры до загрузки', () => {
  it('график активности без данных не уверяет, что их нет', () => {
    mount(createElement(ActivityHeatmap, { activityData: null }));
    expect(host.textContent).not.toContain('Данных пока нет');
    expect(host.textContent).toContain('Загрузка…');
  });

  it('рекорд активности — только настоящий: без написанных слов его нет', () => {
    const show = (written: number[]) => mount(createElement(ActivityHeatmap, {
      activityData: computeActivityData(
        written.map((w, i) => ({ date: `2026-12-${27 - i}`, words: 1000, written_words: w })), new Date(2026, 11, 27)),
    }));
    for (const none of [[], [0, 0]]) {
      show(none);
      expect(host.textContent).toContain('Данных пока нет');
      expect(host.textContent).not.toContain('рекорд');
    }
    show([1]);
    expect(host.textContent).toContain('рекорд: 1 слово');
    show([120, 300]);
    expect(host.textContent).toContain('рекорд: 300 слов');
  });

  it('строка статуса: вместо нуля знаков прочерк, пока текст главы не пришёл', () => {
    mount(createElement(StatusBar, { words: 3 }));
    expect(host.textContent).toContain('Знаков: —');
    mount(createElement(StatusBar, { words: 0, chars: 0 }));
    expect(host.textContent).toContain('Знаков: 0');
  });

  it('дневной счётчик без статистики — прочерк, а не ноль', () => {
    mount(createElement(StatusBar, { todayWords: null, goalWords: 500 }));
    expect(host.textContent).toContain('сегодня · —/500');
  });
});

// Без сети запрос стоит на паузе: ответа не будет, пока связь не вернётся.
describe('без сети и без кэша', () => {
  it.each([
    ['вкладка «Главы»', chaptersTab, 'ещё не упомянут'],
    ['панель версий', versionsPanel, 'Нет сохранённых копий'],
  ])('%s не крутит «Загрузка…», а говорит, что нет сети', async (_name, ui, empty) => {
    onlineManager.setOnline(false);
    mount(ui);
    await settle();
    expect(host.textContent).toContain('Нет сети');
    expect(host.textContent).not.toContain('Загрузка…');
    expect(host.textContent).not.toContain(empty);
  });

  it('график активности говорит о том же', () => {
    mount(createElement(ActivityHeatmap, { activityData: null, offline: true }));
    expect(host.textContent).toContain('Нет сети');
    expect(host.textContent).not.toContain('Загрузка…');
  });
});
