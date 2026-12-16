// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { RichEditor, type Editor } from './RichEditor';
import type { Character } from '../lib/characters';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const characters = [{ id: 'h1', name: 'Анна', position: 0 } as unknown as Character];

let root: Root | null = null;
let host: HTMLDivElement;

beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  act(() => root?.unmount());
  root = null;
  await act(async () => { await vi.runOnlyPendingTimersAsync(); });
  host.remove();
  vi.useRealTimers();
});

/** Alt-клик по имени героя: перехвачен ли он редактором. */
async function altClickName(onMentionClick?: (id: string) => void) {
  const ref: { editor: Editor | null } = { editor: null };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <RichEditor value="<p>Анна тут.</p>" onChange={() => {}} contentKey="c1" characters={characters}
        onMentionClick={onMentionClick} onEditor={(e) => { if (e) ref.editor = e; }} />,
    );
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  const { view } = ref.editor!;
  const event = { target: host.querySelector('.char-mention-first'), altKey: true, clientX: 0, preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as MouseEvent;
  return !!view.someProp('handleClick', (handle) => handle(view, 1, event));
}

describe('клик по имени героя в тексте', () => {
  it('с обработчиком открывает героя', async () => {
    const open = vi.fn();
    expect(await altClickName(open)).toBe(true);
    expect(open).toHaveBeenCalledWith('h1');
  });

  it('без обработчика (Split) остаётся обычным кликом в текст', async () => {
    expect(await altClickName()).toBe(false);
  });
});
