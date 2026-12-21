// @vitest-environment jsdom
import { createElement, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useModalFocus } from './useModalFocus';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

afterEach(() => {
  if (root) act(() => { root!.unmount(); });
  host?.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
});

function Modal({ open }: { open: boolean }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useModalFocus(open, panelRef, inputRef);
  if (!open) return null;
  return createElement(
    'div',
    { ref: panelRef, tabIndex: -1 },
    createElement('input', { ref: inputRef, 'aria-label': 'Первое поле' }),
    createElement('button', { type: 'button' }, 'Действие'),
  );
}

describe('useModalFocus', () => {
  it('ставит фокус на initialRef при открытии, но не отбирает его, если фокус уже внутри панели', () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    // Обычное открытие: фокус снаружи -> rAF ставит фокус в initialRef.
    act(() => { root!.render(createElement(Modal, { open: true })); });
    expect(frames).toHaveLength(1);
    act(() => { frames.shift()!(16); });
    expect(document.activeElement).toBe(host.querySelector('input'));

    // Повторное открытие: до срабатывания rAF фокус уже перевели на кнопку внутри панели.
    act(() => { root!.render(createElement(Modal, { open: false })); });
    act(() => { root!.render(createElement(Modal, { open: true })); });
    const btn = host.querySelector('button')!;
    btn.focus();
    expect(document.activeElement).toBe(btn);

    expect(frames).toHaveLength(1);
    act(() => { frames.shift()!(32); });
    expect(document.activeElement).toBe(btn);
  });
});
