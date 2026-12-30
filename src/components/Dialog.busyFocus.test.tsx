// @vitest-environment jsdom
// Кнопка или поле, отключённые на время запроса, теряют фокус: окно держит его и возвращает.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Dialog } from './Dialog';

let root: Root;
const render = (busy: boolean, open = true) => act(async () => {
  root.render(
    <Dialog open={open} onClose={() => {}} label="Соавторы">
      <input aria-label="Почта" disabled={busy} />
      <fieldset disabled={busy}><button type="button">Из набора</button></fieldset>
      <button type="button" disabled={busy}>Пригласить</button>
      <button type="button">Закрыть</button>
    </Dialog>,
  );
  await new Promise((done) => { setTimeout(done, 40); });
});
const panel = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label)!;
const focus = (el: HTMLElement) => act(async () => el.focus());

beforeEach(async () => {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await render(false);
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });

describe('фокус, пока окно ждёт ответа', () => {
  it.each([
    ['кнопка', () => button('Пригласить')],
    ['кнопка внутри отключённого набора полей', () => button('Из набора')],
    ['поле', () => document.querySelector('input')!],
  ])('%s: на время запроса — на окне, после ответа — обратно', async (_, control) => {
    await focus(control());
    await render(true);
    expect(document.activeElement).toBe(panel());
    await render(false);
    expect(document.activeElement).toBe(control());
  });

  it('автор сам перешёл на другую кнопку: ответ фокус не отбирает', async () => {
    await focus(button('Пригласить'));
    await render(true);
    await focus(button('Закрыть'));
    await render(false);
    expect(document.activeElement).toBe(button('Закрыть'));
  });

  it('кнопка исчезла, пока была отключена (шаг окна сменился): следующую окно держит как обычно', async () => {
    const step = (busy: boolean, first: boolean) => act(async () => {
      root.render(
        <Dialog open onClose={() => {}} label="Соавторы">
          {first && <button type="button" disabled={busy}>Далее</button>}
          <button type="button" disabled={busy && !first}>Готово</button>
        </Dialog>,
      );
      await new Promise((done) => { setTimeout(done, 40); });
    });
    await step(false, true);
    await focus(button('Далее'));
    await step(true, true);
    await step(false, false);
    await focus(button('Готово'));
    await step(true, false);
    expect(document.activeElement).toBe(panel());
    await step(false, false);
    expect(document.activeElement).toBe(button('Готово'));
  });

  it('фокус был на неотключённой кнопке: окно его не трогает', async () => {
    await focus(button('Закрыть'));
    await render(true);
    expect(document.activeElement).toBe(button('Закрыть'));
  });

  it('клавиша ещё зажата, когда пришёл отказ: повторы не отправляют форму снова', async () => {
    await focus(button('Пригласить'));
    await render(true);
    await render(false);
    const repeat = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    button('Пригласить').dispatchEvent(repeat);
    expect(repeat.defaultPrevented).toBe(true);
  });
});
