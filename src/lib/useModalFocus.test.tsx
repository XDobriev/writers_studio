// @vitest-environment jsdom
import { createElement, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isFocusLost, returnToText, typingCursor, useFocusIfLost, useHoldFocusWhileDisabled, useModalFocus } from './useModalFocus';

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

describe('isFocusLost', () => {
  it('фокус на блоке вокруг кнопки (Safari) — потерян, на самой кнопке и в соседнем поле — нет', () => {
    host = document.createElement('div');
    host.innerHTML = '<div id="panel" tabindex="0"><button>Сохранить</button></div><input>';
    document.body.append(host);
    const button = host.querySelector('button')!;
    expect(isFocusLost(button)).toBe(true); // нигде
    host.querySelector<HTMLElement>('#panel')!.focus();
    expect(isFocusLost(button)).toBe(true);
    expect(isFocusLost(null)).toBe(false);
    button.focus();
    expect(isFocusLost(button)).toBe(false);
    host.querySelector('input')!.focus();
    expect(isFocusLost(button)).toBe(false);
  });
});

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

describe('окно, открытое из текста рукописи', () => {
  it('закрыто зажатой клавишей: фокус в тексте, её повторы в текст не попадают', () => {
    host = document.body.appendChild(document.createElement('div'));
    const editor = document.body.appendChild(document.createElement('div'));
    editor.setAttribute('contenteditable', 'true');
    editor.tabIndex = 0;
    root = createRoot(host);
    editor.focus();
    act(() => { root!.render(createElement(Modal, { open: true })); });
    host.querySelector('button')!.focus();
    act(() => { root!.render(createElement(Modal, { open: false })); });
    expect(document.activeElement).toBe(editor);
    const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    editor.dispatchEvent(held);
    expect(held.defaultPrevented).toBe(true);
    editor.remove();
  });
});

describe('курсор возвращается в текст рукописи', () => {
  const text = () => {
    host = document.body.appendChild(document.createElement('div'));
    host.innerHTML = '<div contenteditable="true" tabindex="0"></div><aside></aside><div aria-modal="true"><aside></aside></div>';
    return host.querySelector<HTMLElement>('[contenteditable]')!;
  };

  it('запоминается, только если автор печатал и форма не в шторке', () => {
    const editor = text();
    const [panel, inDrawer] = host!.querySelectorAll('aside');
    expect(typingCursor(panel)).toBeNull();
    editor.focus();
    expect(typingCursor(panel)).toBe(editor);
    expect(typingCursor(inDrawer)).toBeNull();
  });

  it('повторы ещё зажатой клавиши в текст не попадают, новые нажатия и их повторы — попадают', () => {
    const editor = text();
    const reached: string[] = [];
    editor.addEventListener('keydown', (e) => reached.push(`${e.key}${e.repeat ? '…' : ''}`));
    const press = (key: string, repeat = false) => editor.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true }));
    returnToText(editor);
    expect(document.activeElement).toBe(editor);
    expect(press('Enter', true)).toBe(false);
    expect(reached).toEqual([]);
    press('Backspace');
    press('Backspace', true);
    expect(reached).toEqual(['Backspace', 'Backspace…']);
  });
});

describe('кнопка исчезла от своего же нажатия', () => {
  const frame = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });

  it('фокус остаётся у окна, а не уходит на страницу под ним', async () => {
    function Panel({ step }: { step: number }) {
      const ref = useRef<HTMLDivElement>(null);
      useHoldFocusWhileDisabled(true, ref);
      return createElement('div', { ref, tabIndex: -1 }, step === 0 && createElement('button', null, 'Убрать'), createElement('i'));
    }
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => root!.render(createElement(Panel, { step: 0 })));
    await frame();
    host.querySelector('button')!.focus();
    act(() => root!.render(createElement(Panel, { step: 1 })));
    await frame();
    expect(document.activeElement).toBe(host.firstElementChild);
  });

  it('вопрос закрылся, а кнопки, что его открыла, уже нет: фокус у окна под ним', () => {
    host = document.body.appendChild(document.createElement('div'));
    const below = host.appendChild(document.createElement('div'));
    below.setAttribute('aria-modal', 'true');
    below.tabIndex = -1;
    const opener = below.appendChild(document.createElement('button'));
    const mountPoint = host.appendChild(document.createElement('div'));
    root = createRoot(mountPoint);
    opener.focus();
    act(() => { root!.render(createElement(Modal, { open: true })); });
    mountPoint.querySelector('button')!.focus();
    opener.remove();
    act(() => { root!.render(createElement(Modal, { open: false })); });
    expect(document.activeElement).toBe(below);
  });

  it('Safari: запомнился блок вокруг кнопки, а фокус уже на соседней записи — блок его не забирает', () => {
    host = document.body.appendChild(document.createElement('div'));
    const list = document.body.appendChild(document.createElement('div'));
    list.innerHTML = '<div aria-modal="true" tabindex="-1"><button>Отозвать</button></div>';
    const panel = list.querySelector<HTMLElement>('div')!;
    const neighbour = list.querySelector('button')!;
    root = createRoot(host);
    panel.focus();
    act(() => { root!.render(createElement(Modal, { open: true })); });
    neighbour.focus();
    act(() => { root!.render(createElement(Modal, { open: false })); });
    expect(document.activeElement).toBe(neighbour);
    // «Отмена»: соседа никто не выбирал, фокус возвращается блоку.
    panel.focus();
    act(() => { root!.render(createElement(Modal, { open: true })); });
    host.querySelector('button')!.focus();
    act(() => { root!.render(createElement(Modal, { open: false })); });
    expect(document.activeElement).toBe(panel);
    list.remove();
  });

  it('useFocusIfLost: ставит потерянный фокус, занятый не отбирает', () => {
    function Row({ saved }: { saved: number }) {
      const ref = useRef<HTMLInputElement>(null);
      useFocusIfLost(saved, () => ref.current);
      return createElement('div', null, createElement('input', { ref }), createElement('button', { disabled: saved === 1 }, 'Сохранить'), createElement('a', { href: '#' }, 'Другое'));
    }
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => root!.render(createElement(Row, { saved: 0 })));
    expect(document.activeElement).toBe(document.body);
    host.querySelector('button')!.focus();
    act(() => root!.render(createElement(Row, { saved: 1 })));
    expect(document.activeElement).toBe(host.querySelector('input'));
    host.querySelector('a')!.focus();
    act(() => root!.render(createElement(Row, { saved: 2 })));
    expect(document.activeElement).toBe(host.querySelector('a'));
  });
});
