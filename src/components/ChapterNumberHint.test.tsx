// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { ChapterNumberHint } from './ChapterNumberHint';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chapters = [{ id: 'a', title: 'Глава 1' }, { id: 'b', title: 'Глава 2' }, { id: 'c', title: 'Глава 3' }];

async function mount() {
  vi.useFakeTimers();
  const el = document.createElement('div');
  const root = createRoot(el);
  const onRestore = vi.fn();
  const render = async (title: string) => {
    await act(async () => {
      root.render(<ChapterNumberHint chapterId="b" title={title} chapters={chapters.map((c) => (c.id === 'b' ? { ...c, title } : c))} onRestore={onRestore} />);
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
  };
  return { el, root, render, onRestore };
}

describe('ChapterNumberHint', () => {
  it('после названия без «Глава N» объясняет, куда делся номер, и возвращает его', async () => {
    const { el, root, render, onRestore } = await mount();
    await render('Глава 2');
    expect(el.textContent).toBe('');
    await render('Башня с часами');
    expect(el.textContent).toContain('идёт без номера');
    act(() => { el.querySelector('button')!.click(); });
    expect(onRestore).toHaveBeenCalledWith('Глава 2. Башня с часами');
    await act(async () => { root.unmount(); });
    vi.useRealTimers();
  });

  it.each([
    ['Глава 3 Тени', 'Глава 2. Тени'],
    ['Глава третья', 'Глава 2'],
    ['Глава двадцать первая. Тени', 'Глава 2. Тени'],
    ['Глава IV: Тени', 'Глава 2. Тени'],
    ['Служебная глава', 'Глава 2'],
    ['Глава о любви', 'Глава 2. Глава о любви'],
  ])('«%s» при возврате номера становится «%s»', async (title, restored) => {
    const { el, root, render, onRestore } = await mount();
    await render('Глава 2');
    await render(title);
    act(() => { el.querySelector('button')!.click(); });
    expect(onRestore).toHaveBeenCalledWith(restored);
    await act(async () => { root.unmount(); });
    vi.useRealTimers();
  });

  it('молчит у главы, которая и так была без номера, и при «Пролог»', async () => {
    const { el, root, render } = await mount();
    await render('Заметки на полях');
    await render('Башня');
    expect(el.textContent).toBe('');
    await act(async () => { root.unmount(); });
    vi.useRealTimers();
  });
});
