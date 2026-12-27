// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: null, initializing: false }) }));
vi.mock('../lib/profiles', () => ({ getLifetimeSlotsRemaining: () => Promise.resolve(10), getProfile: vi.fn() }));

import Landing from './Landing';

window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(MemoryRouter, null, createElement(Landing))); });
});

afterEach(() => { act(() => root.unmount()); host.remove(); });

// Правило Still Landing в docs/design.md.
describe('лендинг ниже первого экрана стоит спокойно', () => {
  it('секции видны сразу: прокрученный пререндер не гаснет, когда приходит React', () => {
    const hidden = [...host.querySelectorAll<HTMLElement>('main [style*="opacity"]')]
      .filter((el) => el.style.opacity === '0' && !el.closest('.lnd-hero'));
    expect(hidden.map((el) => el.textContent?.slice(0, 40))).toEqual([]);
    expect(host.querySelectorAll('.lnd-price-card')).toHaveLength(3);
  });

  it('слово «книга» в конце страницы не едет за прокруткой', () => {
    const deco = host.querySelector<HTMLElement>('.lnd-cta-deco')!;
    const before = deco.style.transform;
    act(() => {
      vi.stubGlobal('scrollY', 900);
      window.dispatchEvent(new Event('scroll'));
    });
    vi.unstubAllGlobals();
    expect(before).toBe('translateY(-50%) rotate(-8deg)');
    expect(deco.style.transform).toBe(before);
  });

  it('макеты и карточки не двигаются при наведении', () => {
    const css = readFileSync('src/styles/design-system.css', 'utf8');
    const moving = [...css.matchAll(/([^{}]*\.lnd-[^{}]*:hover[^{}]*)\{([^}]*)\}/g)].filter(([, , body]) => /transform|box-shadow/.test(body));
    expect(moving.map(([, selector]) => selector.trim())).toEqual([]);
  });
});
