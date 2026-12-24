// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SeriesNameEdit } from './SeriesNameEdit';

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

function mount(onRename: (next: string) => Promise<void>) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  act(() => root!.render(<SeriesNameEdit name="Хроники" onRename={onRename} />));
  act(() => el.querySelector<HTMLButtonElement>('.series-name-edit')!.click());
  return el;
}
const input = (el: HTMLElement) => el.querySelector<HTMLInputElement>('.series-name-input');
function type(el: HTMLElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input(el)!, value);
    input(el)!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const press = (el: HTMLElement, key: string) =>
  act(async () => { input(el)!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });

describe('SeriesNameEdit', () => {
  it('при сбое оставляет набранное имя и показывает причину рядом; «Повторить» шлёт его снова', async () => {
    const onRename = vi.fn<(next: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(undefined);
    const el = mount(onRename);
    type(el, 'Хроники Верхнеозёрска');
    await press(el, 'Enter');

    expect(input(el)!.value).toBe('Хроники Верхнеозёрска');
    expect(el.querySelector('[role=alert]')?.textContent).toContain('Не удалось переименовать серию');

    // Уход из поля сам по себе запрос не повторяет.
    await act(async () => input(el)!.blur());
    expect(onRename).toHaveBeenCalledTimes(1);

    const retry = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Повторить')!;
    await act(async () => retry.click());
    expect(onRename.mock.calls).toEqual([['Хроники Верхнеозёрска'], ['Хроники Верхнеозёрска']]);
    expect(input(el)).toBeNull();
    expect(document.activeElement?.className).toBe('series-name-edit');
  });

  it('после сбоя имя поправили и нажали «Отмена»: второй запрос не уходит', async () => {
    const onRename = vi.fn<(next: string) => Promise<void>>().mockRejectedValue(new Error('boom'));
    const el = mount(onRename);
    type(el, 'Имя 1');
    await press(el, 'Enter');
    type(el, 'Имя 2');
    const cancel = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Отмена')!;
    // Мышь: нажатие не уводит фокус из поля. Клавиатура: Tab на «Отмена» — ещё не сохранение.
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => { cancel.dispatchEvent(down); });
    expect(down.defaultPrevented).toBe(true);
    await act(async () => cancel.focus());
    await act(async () => cancel.click());
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(input(el)).toBeNull();
    expect(el.textContent).toContain('«Хроники»');
  });

  it('пока имя пишется, поле открыто, а второй Enter и уход из поля не шлют запрос ещё раз', async () => {
    let done = () => {};
    const onRename = vi.fn(() => new Promise<void>((r) => { done = r; }));
    const el = mount(onRename);
    type(el, 'Новое имя');
    await press(el, 'Enter');
    await press(el, 'Enter');
    await act(async () => input(el)!.blur());
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(input(el)!.readOnly).toBe(true);
    await act(async () => done());
    expect(input(el)).toBeNull();
  });

  it('Escape и неизменённое имя закрывают поле без запроса', async () => {
    const onRename = vi.fn(async () => {});
    const el = mount(onRename);
    type(el, 'Другое');
    await press(el, 'Escape');
    expect(input(el)).toBeNull();
    act(() => el.querySelector<HTMLButtonElement>('.series-name-edit')!.click());
    expect(input(el)!.value).toBe('Хроники');
    await press(el, 'Enter');
    expect(input(el)).toBeNull();
    expect(onRename).not.toHaveBeenCalled();
  });
});
