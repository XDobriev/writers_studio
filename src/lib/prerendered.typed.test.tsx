// @vitest-environment jsdom
// Набранное в поле пререндера, пока грузился JS, переходит в страницу React вместе с курсором.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { PageMotion } from '../components/PageMotion';
import { settlePrerender } from './prerendered';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;

/** Как анкета: ответы лежат в одном объекте, поэтому правки двух полей в одном такте затёрли бы друг друга. */
function Sheet() {
  const [sheet, setSheet] = useState({ name: '', gap: '', age: '30' });
  return (
    <form>
      <input id="name" value={sheet.name} onChange={(e) => setSheet({ ...sheet, name: e.target.value })} />
      <textarea id="gap" value={sheet.gap} onChange={(e) => setSheet({ ...sheet, gap: e.target.value })} />
      <input id="age" value={sheet.age} onChange={(e) => setSheet({ ...sheet, age: e.target.value })} />
      <output>{JSON.stringify(sheet)}</output>
    </form>
  );
}
const PRERENDER = '<form><input id="name" value=""><textarea id="gap"></textarea><input id="age" value="30"></form>';
const mount = () => act(async () => { root.render(<PageMotion><Sheet /></PageMotion>); });
const field = (id: string) => host.querySelector<HTMLInputElement>(`#${id}`)!;

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); document.body.replaceChildren(); });

it('ответы и курсор на месте после появления страницы', async () => {
  host.innerHTML = PRERENDER;
  settlePrerender(host, document.documentElement);
  const layer = document.getElementById('prerender')!;
  layer.querySelector<HTMLInputElement>('#name')!.value = 'Марта';
  const gap = layer.querySelector<HTMLTextAreaElement>('#gap')!;
  gap.value = 'Шутит';
  gap.focus();

  await mount();
  expect(document.getElementById('prerender')).toBeNull();
  expect(JSON.parse(host.querySelector('output')!.textContent!)).toEqual({ name: 'Марта', gap: 'Шутит', age: '30' });
  expect(document.activeElement).toBe(field('gap'));
});

it('нетронутые поля страницу не меняют и фокус не забирают', async () => {
  host.innerHTML = PRERENDER;
  settlePrerender(host, document.documentElement);
  await mount();
  expect(JSON.parse(host.querySelector('output')!.textContent!)).toEqual({ name: '', gap: '', age: '30' });
  expect(document.activeElement).toBe(document.body);
});
