// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { isSaveShortcut, saveStatusLabel, useSaveShortcut } from './saveStatus';

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

describe('isSaveShortcut', () => {
  it('Ctrl+S по коду, по латинскому и по русскому символу', () => {
    expect(isSaveShortcut(key({ ctrlKey: true, code: 'KeyS', key: 's' }))).toBe(true);
    expect(isSaveShortcut(key({ ctrlKey: true, code: 'KeyS', key: 'ы' }))).toBe(true);
    expect(isSaveShortcut(key({ ctrlKey: true, code: 'KeyO', key: 'S' }))).toBe(true);
    expect(isSaveShortcut(key({ ctrlKey: true, code: 'KeyO', key: 'Ы' }))).toBe(true);
  });
  it('без модификатора, с Shift/Alt и другие клавиши — нет', () => {
    expect(isSaveShortcut(key({ code: 'KeyS', key: 's' }))).toBe(false);
    expect(isSaveShortcut(key({ ctrlKey: true, shiftKey: true, code: 'KeyS', key: 'S' }))).toBe(false);
    expect(isSaveShortcut(key({ ctrlKey: true, altKey: true, code: 'KeyS', key: 's' }))).toBe(false);
    expect(isSaveShortcut(key({ ctrlKey: true, code: 'KeyA', key: 'a' }))).toBe(false);
  });
  it('на Mac нужен Cmd, а не Ctrl', () => {
    const spy = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    expect(isSaveShortcut(key({ metaKey: true, code: 'KeyS', key: 's' }))).toBe(true);
    expect(isSaveShortcut(key({ ctrlKey: true, code: 'KeyS', key: 's' }))).toBe(false);
    spy.mockRestore();
  });
});

describe('useSaveShortcut', () => {
  let root: Root | null = null;
  afterEach(() => { if (root) act(() => root!.unmount()); root = null; });

  it('вызывает свежий обработчик и гасит действие браузера; после размонтирования молчит', () => {
    const first = vi.fn();
    const second = vi.fn();
    const C = ({ fn }: { fn: () => void }) => { useSaveShortcut(fn); return null; };
    root = createRoot(document.createElement('div'));
    act(() => root!.render(createElement(C, { fn: first })));
    act(() => root!.render(createElement(C, { fn: second })));
    const e = key({ ctrlKey: true, code: 'KeyS', key: 's' });
    document.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    const other = key({ ctrlKey: true, code: 'KeyA', key: 'a' });
    document.dispatchEvent(other);
    expect(other.defaultPrevented).toBe(false);
    act(() => root!.unmount()); root = null;
    document.dispatchEvent(key({ ctrlKey: true, code: 'KeyS', key: 's' }));
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('saveStatusLabel', () => {
  const at = new Date(2026, 0, 1, 9, 5);
  it('studio: тексты статусной плашки', () => {
    expect(saveStatusLabel('studio', 'saving').text).toBe('Сохранение…');
    expect(saveStatusLabel('studio', 'error').text).toBe('Изменения не отправлены');
    expect(saveStatusLabel('studio', 'offline', null, true).text).toBe('Офлайн · на устройстве');
    expect(saveStatusLabel('studio', 'offline', at, true).text).toBe('Сохранено локально · 09:05');
    expect(saveStatusLabel('studio', 'saved', at).text).toBe('Сохранено · 09:05');
    expect(saveStatusLabel('studio', 'idle', at).text).toBe('Сохранено · 09:05');
    expect(saveStatusLabel('studio', 'idle').text).toBe('Готов к работе');
  });
  it('офлайн без локального хранилища: не обещает ни диск, ни устройство (L-32)', () => {
    for (const variant of ['studio', 'focus', 'split'] as const) {
      const { text } = saveStatusLabel(variant, 'offline', at, false);
      expect(text).toContain('только в этой вкладке');
      expect(text).not.toMatch(/устройств|диск|локально/i);
    }
  });
  it('без сети, пока править было нечего или всё уже отправлено, пишет «Офлайн»', () => {
    for (const state of ['idle', 'saved'] as const) {
      expect(saveStatusLabel('studio', state, at, true, false).text).toBe('Офлайн');
      expect(saveStatusLabel('split', state, null, true, false).text).toBe('● офлайн');
      expect(saveStatusLabel('focus', state, null, true, false)).toEqual({ text: '● офлайн', color: 'var(--warn)' });
    }
    expect(saveStatusLabel('studio', 'offline', at, true, false).text).toBe('Сохранено локально · 09:05');
    expect(saveStatusLabel('studio', 'error', null, true, false).text).toBe('Изменения не отправлены');
  });
  it('focus: текст и цвет', () => {
    expect(saveStatusLabel('focus', 'idle').text).toBe('');
    expect(saveStatusLabel('focus', 'saved')).toEqual({ text: '● сохранено', color: 'var(--ok)' });
    expect(saveStatusLabel('focus', 'error').text).toBe('● ошибка');
  });
  it('split: строка статуса', () => {
    expect(saveStatusLabel('split', 'idle').text).toBe('автосохранение');
    expect(saveStatusLabel('split', 'saved').text).toBe('● обе панели сохранены');
    expect(saveStatusLabel('split', 'error').text).toBe('не сохранено — повтор автоматически');
  });
});
