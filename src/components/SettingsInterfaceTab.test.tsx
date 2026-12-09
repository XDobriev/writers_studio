// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SettingsInterfaceTab } from './SettingsInterfaceTab';
import { isSpellcheckEnabled, setSpellcheckEnabled } from '../lib/spellcheckSetting';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  setSpellcheckEnabled(true);
  localStorage.clear();
});

function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<SettingsInterfaceTab />));
  return host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
}

describe('Настройки → Интерфейс: проверка орфографии', () => {
  it('по умолчанию выключена и включается галочкой', () => {
    localStorage.clear();
    const box = mount();
    expect(box.checked).toBe(false);
    expect(box.closest('label')?.textContent).toContain('Проверка орфографии');
    expect(box.closest('label')?.textContent).toContain('Текст главы отправляется в Яндекс');

    act(() => box.click());

    expect(box.checked).toBe(true);
    expect(isSpellcheckEnabled()).toBe(true);
  });

  it('показывает сохранённый выбор', () => {
    setSpellcheckEnabled(false);
    expect(mount().checked).toBe(false);
  });

  it('подписана ссылкой на Яндекс.Спеллер', () => {
    mount();
    const link = host.querySelector('a[href="http://api.yandex.ru/speller/"]');
    expect(link?.textContent).toBe('Проверка правописания: Яндекс.Спеллер');
  });
});
