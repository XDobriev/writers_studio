// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CharacterCard } from './CharacterCard';

let root: Root;
let host: HTMLDivElement;

afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('CharacterCard', () => {
  it('без роутера показывает имя, роль и цитату и зовёт onOpen по кнопке', () => {
    const onOpen = vi.fn();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root.render(createElement(CharacterCard, {
        character: { name: 'Иней Ворон', role: 'protagonist', avatar_url: null, quote: 'Ни шагу назад', personality: '' },
        onOpen,
      }));
    });

    expect(host.textContent).toContain('Иней Ворон');
    expect(host.textContent).toContain('Главный герой');
    expect(host.textContent).toContain('«Ни шагу назад»');

    const button = host.querySelector('button')!;
    expect(button.textContent).toBe('Открыть карточку →');
    act(() => { button.click(); });
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
