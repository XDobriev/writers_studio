// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StatusBar } from './StatusBar';

let root: Root;
const mount = async (width: number, onGoalChange?: (goal: number) => void, saveState?: 'error' | 'offline') => {
  vi.stubGlobal('matchMedia', (query: string) => {
    const max = Number(/max-width: (\d+)px/.exec(query)?.[1] ?? Infinity);
    const min = Number(/min-width: (\d+)px/.exec(query)?.[1] ?? 0);
    return { matches: width <= max && width >= min, addEventListener() {}, removeEventListener() {} };
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(<StatusBar statusLabel="Сохранено · 16:16" todayWords={123} goalWords={1000} streak={12} saveState={saveState} onGoalChange={onGoalChange} />));
  return host.querySelector('.status')!.textContent!.replace(/\s/g, ' ');
};
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

const typingInText = () => {
  const text = document.body.appendChild(document.createElement('div'));
  text.setAttribute('contenteditable', 'true');
  text.tabIndex = 0;
  text.focus();
  return text;
};
/** Щелчок, как в браузере: фокус уходит на кнопку, если mousedown не отменён. */
const mouse = async (target: HTMLElement) => {
  const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  act(() => { target.dispatchEvent(down); });
  if (!down.defaultPrevented) act(() => target.focus());
  await act(async () => target.click());
};

describe('строка состояния редактора', () => {
  it.each(['Шрифт редактора', 'Фоновые звуки'])('«%s»: открыть мышью посреди набора и закрыть Esc — курсор в тексте; без набора фокус на кнопке', async (label) => {
    await mount(1440);
    const opener = document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
    const escape = () => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    const text = typingInText();
    await mouse(opener);
    expect(opener.getAttribute('aria-expanded')).toBe('true');
    await escape();
    expect(opener.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(text);

    text.blur();
    await mouse(opener);
    await escape();
    expect(document.activeElement).toBe(opener);
  });

  it('на телефоне короткая, чтобы уместиться без прокрутки вбок', async () => {
    const text = await mount(440);
    expect(text).toContain('сегодня 123/1 000');
    expect(text).not.toContain('слов');
  });

  it.each(['error', 'offline'] as const)('на телефоне цель уступает место подписи о несохранённом тексте (%s), на компьютере — нет (B-72)', async (state) => {
    expect(await mount(440, undefined, state)).not.toContain('123');
    act(() => root.unmount());
    expect(await mount(1440, undefined, state)).toContain('123/1 000');
  });

  it('на телефоне правка цели тоже короткая', async () => {
    await mount(440);
    const goal = document.querySelector<HTMLElement>('.status [role="button"]')!;
    await act(async () => goal.click());
    expect(document.querySelector('.status input')).toBeTruthy();
    expect(document.querySelector('.status')!.textContent).not.toContain('слов');
  });

  it('на телефоне боком цель короткая, но кнопки на месте', async () => {
    expect(await mount(667)).toContain('сегодня 123/1 000');
    expect(document.querySelector('.status')!.textContent).not.toContain('1 000 слов');
    expect(document.querySelector('[aria-label="Шрифт редактора"]')).toBeTruthy();
  });

  it('на компьютере полная', async () => {
    expect(await mount(1440)).toContain('сегодня · 123/1 000 слов');
  });

  describe('правка дневной цели', () => {
    const goal = () => document.querySelector<HTMLElement>('.status__goal')!;
    const input = () => document.querySelector<HTMLInputElement>('.status__goal-input')!;
    const press = (el: HTMLElement, key: string, repeat = false) =>
      act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true })); });
    const type = (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
      input().dispatchEvent(new Event('input', { bubbles: true }));
    });

    it('после Enter и Escape фокус возвращается на цель, а Escape ничего не меняет', async () => {
      const onGoalChange = vi.fn();
      await mount(1440, onGoalChange);
      await press(goal(), 'Enter');
      await type('700');
      await press(input(), 'Escape');
      expect(document.activeElement).toBe(goal());
      expect(onGoalChange).not.toHaveBeenCalled();
      await press(goal(), 'Enter');
      await type('700');
      await press(input(), 'Enter');
      expect(document.activeElement).toBe(goal());
      expect(onGoalChange.mock.calls).toEqual([[700]]);
    });

    it.each(['Enter', 'Escape'])('цель открыли мышью посреди набора: после %s курсор снова в тексте', async (key) => {
      await mount(1440);
      const text = typingInText();
      await mouse(goal());
      act(() => input().focus());
      const closing = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      await act(async () => { input().dispatchEvent(closing); });
      expect(document.activeElement).toBe(text);
      // Курсор уже в тексте, а нажатие ещё не закончено: без отмены Enter добавил бы абзац.
      expect(closing.defaultPrevented).toBe(true);
      // Зажатая клавиша не должна дописать в главу пустые строки.
      const held = new KeyboardEvent('keydown', { key, repeat: true, bubbles: true, cancelable: true });
      text.dispatchEvent(held);
      expect(held.defaultPrevented).toBe(true);
    });

    it('зажатый Enter не открывает поле заново', async () => {
      await mount(1440);
      await press(goal(), 'Enter', true);
      expect(input()).toBeNull();
    });

    it('число длиннее пяти цифр не набрать: база его не примет', async () => {
      await mount(1440);
      await press(goal(), 'Enter');
      await type('99999999999');
      expect(input().value).toBe('99999');
    });
  });
});
