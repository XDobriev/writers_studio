// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { isSaveShortcut, saveStatusLabel } from './saveStatus';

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

describe('saveStatusLabel', () => {
  const at = new Date(2026, 0, 1, 9, 5);
  it('тексты статусной плашки', () => {
    expect(saveStatusLabel('saving')).toBe('Сохранение…');
    expect(saveStatusLabel('error')).toBe('Изменения не отправлены');
    expect(saveStatusLabel('offline', null, true)).toBe('Офлайн · на устройстве');
    expect(saveStatusLabel('offline', at, true)).toBe('Сохранено локально · 09:05');
    expect(saveStatusLabel('saved', at)).toBe('Сохранено · 09:05');
    expect(saveStatusLabel('idle', at)).toBe('Сохранено · 09:05');
    expect(saveStatusLabel('idle')).toBe('Готов к работе');
  });
  it('офлайн без локального хранилища: не обещает ни диск, ни устройство (L-32)', () => {
    const text = saveStatusLabel('offline', at, false);
    expect(text).toContain('только в этой вкладке');
    expect(text).not.toMatch(/устройств|диск|локально/i);
  });
  it('без сети, пока править было нечего или всё уже отправлено, пишет «Офлайн»', () => {
    for (const state of ['idle', 'saved'] as const) {
      expect(saveStatusLabel(state, at, true, false)).toBe('Офлайн');
    }
    expect(saveStatusLabel('offline', at, true, false)).toBe('Сохранено локально · 09:05');
    expect(saveStatusLabel('error', null, true, false)).toBe('Изменения не отправлены');
  });
});
