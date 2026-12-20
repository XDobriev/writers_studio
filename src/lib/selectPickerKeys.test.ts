// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { keepSelectPickerKeys } from './selectPickerKeys';

describe('keepSelectPickerKeys', () => {
  const onDocument = vi.fn();
  beforeAll(() => {
    keepSelectPickerKeys();
    document.addEventListener('keydown', onDocument);
    document.body.innerHTML = '<select><option>Пролог</option></select>';
  });
  afterEach(() => { onDocument.mockClear(); });

  const press = (selector: string, init: KeyboardEventInit) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    document.querySelector(selector)!.dispatchEvent(event);
    return event;
  };

  it('Escape из открытого списка не доходит до страницы и не отменяется', () => {
    // отмена оставила бы список открытым
    expect(press('option', { key: 'Escape' }).defaultPrevented).toBe(false);
    expect(onDocument).not.toHaveBeenCalled();
  });

  it('с закрытого поля клавиши доходят как раньше', () => {
    press('select', { key: 'Escape' });
    expect(onDocument).toHaveBeenCalledTimes(1);
  });

  it('сочетания с Ctrl и ⌘ из списка проходят (сохранение)', () => {
    press('option', { key: 's', ctrlKey: true });
    press('option', { key: 's', metaKey: true });
    expect(onDocument).toHaveBeenCalledTimes(2);
  });
});
