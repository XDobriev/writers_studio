// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { isSpellcheckEnabled, isSpellcheckUndecided, setSpellcheckEnabled } from './spellcheckSetting';

afterEach(() => {
  vi.restoreAllMocks();
  setSpellcheckEnabled(true);
  localStorage.clear();
});

describe('выбор «проверять орфографию»', () => {
  it('пока человек не выбрал, проверка выключена', () => {
    localStorage.clear();
    expect(isSpellcheckEnabled()).toBe(false);
    expect(isSpellcheckUndecided()).toBe(true);
  });

  it('включение переживает перезагрузку, и вопрос больше не задаётся', () => {
    setSpellcheckEnabled(true);
    expect(localStorage.getItem('as-spellcheck')).toBe('on');
    expect(isSpellcheckEnabled()).toBe(true);
    expect(isSpellcheckUndecided()).toBe(false);
  });

  it('выключение переживает перезагрузку (localStorage)', () => {
    setSpellcheckEnabled(false);
    expect(localStorage.getItem('as-spellcheck')).toBe('off');
    expect(isSpellcheckEnabled()).toBe(false);
  });

  it('если хранилище переполнено, выключение всё равно действует в этой вкладке', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    setSpellcheckEnabled(false);
    expect(isSpellcheckEnabled()).toBe(false);
  });
});
