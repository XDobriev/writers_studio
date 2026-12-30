// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { AmbientSoundControl } from './AmbientSoundControl';

let root: Root;
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

/** Ползунок тянут: фокус уходит на него, как в браузере. */
function dragVolume(pointerType: 'mouse' | 'touch') {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const editor = document.body.appendChild(document.createElement('div'));
  editor.setAttribute('contenteditable', 'true');
  editor.tabIndex = 0;
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(createElement(AmbientSoundControl)));
  act(() => host.querySelector('button')!.click());
  const slider = host.querySelector<HTMLInputElement>('input[type="range"]')!;
  editor.focus();
  act(() => { slider.dispatchEvent(Object.assign(new MouseEvent('pointerdown', { bubbles: true }), { pointerType })); });
  slider.focus();
  act(() => { document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true })); });
  return { editor, slider };
}

it('громкость поменяли мышью посреди набора: курсор снова в тексте, стрелки двигают его, а не ползунок (B-70)', () => {
  const { editor } = dragVolume('mouse');
  expect(document.activeElement).toBe(editor);
});

it('после касания фокус в текст не переводим: открылась бы клавиатура', () => {
  const { slider } = dragVolume('touch');
  expect(document.activeElement).toBe(slider);
});
