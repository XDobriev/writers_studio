// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('../lib/supabase', () => ({ supabase: {}, storagePathFromPublicUrl: vi.fn() }));

import { DEMO_ARTICLES, DEMO_CHAPTERS, DEMO_CHARACTERS, DEMO_LOCATIONS, DEMO_TIMELINE, demoChapter, restoredChapters, sameOutline } from '../lib/demoBook';
import { DemoEncyclopediaView, DemoStructureView, DemoTimelineView } from './DemoBookViews';
import { DemoCastContext, type DemoCast } from '../lib/demoCast';

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const cast = { chapters: DEMO_CHAPTERS, articles: DEMO_ARTICLES, characters: [], locations: [], notes: [], textOf: () => '', membersOf: () => [] } as unknown as DemoCast;
const render = (node: ReactNode) => act(async () => {
  root.render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><DemoCastContext.Provider value={cast}>{node}</DemoCastContext.Provider></MemoryRouter>
    </QueryClientProvider>,
  );
});

describe('разделы учебной книги в демо', () => {
  it('хронология: все события, ссылка ведёт в главу события', async () => {
    await render(<DemoTimelineView events={DEMO_TIMELINE} chapters={DEMO_CHAPTERS} people={DEMO_CHARACTERS} places={DEMO_LOCATIONS} />);
    expect(host.querySelectorAll('.demo-event')).toHaveLength(DEMO_TIMELINE.length);
    const linked = DEMO_TIMELINE.filter((e) => e.chapter_id);
    const hrefs = [...host.querySelectorAll('.demo-event__chapter')].map((a) => a.getAttribute('href'));
    expect(hrefs).toHaveLength(linked.length);
    linked.forEach((e, i) => expect(hrefs[i]).toContain(e.chapter_id!));
    expect(host.textContent).toContain('Иней Ворон, Лето Маркис · Серая Цапля');
  });

  it('энциклопедия: ссылка из поста открывает нужную статью, правки закрыты', async () => {
    const article = DEMO_ARTICLES[2];
    await render(<DemoEncyclopediaView articles={DEMO_ARTICLES} target={{ view: 'encyclopedia', articleId: article.id }} onOpen={() => {}} />);
    expect(host.querySelector('.en-scroll')?.textContent).toContain(article.title);
    expect(host.querySelectorAll('.en-scroll :is(textarea, input):not([readonly]):not([disabled])')).toHaveLength(0);
  });

  it('доска: кнопка возврата есть, только когда есть что возвращать', async () => {
    const onReset = vi.fn();
    const board = (reset?: () => void) => (
      <DemoStructureView chapters={DEMO_CHAPTERS} onReorder={() => {}} onStatusChange={() => {}} onSynopsisChange={() => {}} onDeleteChapter={() => {}} onReset={reset} />
    );
    const button = () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Вернуть исходный вид');
    await render(board());
    expect(button()).toBeUndefined();
    await render(board(onReset));
    await act(async () => button()!.click());
    expect(onReset).toHaveBeenCalledOnce();
  });
});

describe('исходный вид доски', () => {
  it('возвращает порядок, удалённые главы и синопсисы, а набранный текст и новую главу не трогает', () => {
    const own = demoChapter('own', { title: 'Моя глава', position: 0 });
    const [first, second, , ...rest] = DEMO_CHAPTERS; // третья удалена
    const changed = [own, { ...second, words: 7, synopsis: 'другой' }, first, ...rest].map((c, position) => ({ ...c, position }));
    const restored = restoredChapters(changed);
    expect(restored.map((c) => c.id)).toEqual([...DEMO_CHAPTERS.map((c) => c.id), 'own']);
    expect(restored[1]).toMatchObject({ synopsis: second.synopsis, words: 7 });
    expect(restored.map((c) => c.position)).toEqual(restored.map((_, i) => i));
    expect(sameOutline(changed, restored)).toBe(false);
    expect(sameOutline(restored, restoredChapters(restored))).toBe(true);
  });
});
