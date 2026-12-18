// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLocationChapters } from './useLocationChapters';

const texts = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('./crossrefs', () => ({ loadChapterTextEntries: texts.load }));

const places = [{ id: 'city', name: 'Ривенделл' }];
const chapter = (id: string, text: string) => ({ id, title: id, position: 0, text });

describe('useLocationChapters', () => {
  it('повторный вход на карту видит место, вписанное в главу', async () => {
    const client = new QueryClient();
    let found: string[] = [];
    function Probe() {
      found = (useLocationChapters('b1', places).byLocation.get('city') ?? []).map((c) => c.id);
      return null;
    }
    const open = async () => {
      const root = createRoot(document.createElement('div'));
      await act(async () => {
        root.render(createElement(QueryClientProvider, { client }, createElement(Probe)));
      });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      return root;
    };

    texts.load.mockResolvedValueOnce([chapter('c1', 'Пусто.')]);
    const first = await open();
    expect(found).toEqual([]);
    act(() => first.unmount());

    texts.load.mockResolvedValueOnce([chapter('c1', 'Снова Ривенделл.')]);
    const second = await open();
    expect(found).toEqual(['c1']);
    act(() => second.unmount());
  });

  it('переименование места пересчитывает упоминания после паузы, а новое место — сразу', async () => {
    const client = new QueryClient();
    let found: Record<string, string[]> = {};
    function Probe({ list }: { list: typeof places }) {
      const { byLocation } = useLocationChapters('b2', list);
      found = Object.fromEntries(list.map((p) => [p.id, (byLocation.get(p.id) ?? []).map((c) => c.id)]));
      return null;
    }
    const root = createRoot(document.createElement('div'));
    const show = (list: typeof places) => act(async () => {
      root.render(createElement(QueryClientProvider, { client }, createElement(Probe, { list })));
    });

    texts.load.mockResolvedValueOnce([chapter('c1', 'Ривенделл и Мордор.')]);
    await show(places);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(found).toEqual({ city: ['c1'] });

    vi.useFakeTimers();
    try {
      const renamed = [{ id: 'city', name: 'Гондор' }];
      await show(renamed);
      expect(found).toEqual({ city: ['c1'] });
      await act(async () => { vi.advanceTimersByTime(600); });
      expect(found).toEqual({ city: [] });

      await show([...renamed, { id: 'dark', name: 'Мордор' }]);
      expect(found).toEqual({ city: [], dark: ['c1'] });
    } finally {
      vi.useRealTimers();
      act(() => root.unmount());
    }
  });
});
