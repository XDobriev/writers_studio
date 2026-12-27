// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { LandingHeroEditor } from './LandingHeroEditor';
import { HOVER_DELAY_MS } from '../lib/useCharacterHover';
import { HERO_CAPTURE } from '../data/heroCapture';

let root: Root;
let host: HTMLDivElement;
let path = '';
let search = '';

function Path() {
  const loc = useLocation();
  path = loc.pathname;
  search = loc.search;
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root.render(createElement(MemoryRouter, null, createElement(Path), createElement(LandingHeroEditor)));
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const frame = () => host.querySelector<HTMLElement>('.lnd-hero-frame')!;
const name = () => host.querySelector<HTMLButtonElement>('.lnd-hero-name')!;
const card = () => host.querySelector('.ym-hide-content');
const openDemo = () => host.querySelector<HTMLAnchorElement>('.lnd-hero-open')!;
const escape = (target: Element) => act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });

/** jsdom не знает PointerEvent: событие мыши с типом указателя React принимает так же. */
function pointer(type: string, target: Element, pointerType: 'mouse' | 'touch', relatedTarget: EventTarget | null = null) {
  const event = new MouseEvent(type, { bubbles: true, relatedTarget });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  act(() => { target.dispatchEvent(event); });
}
const click = (target: HTMLElement) => act(() => { target.click(); });
const wait = () => act(() => { vi.advanceTimersByTime(HOVER_DELAY_MS); });

function tap(target: HTMLElement) {
  pointer('pointerdown', target, 'touch');
  click(target);
}

describe('LandingHeroEditor', () => {
  it('сначала карточка открыта', () => {
    expect(card()).not.toBeNull();
    expect(name().getAttribute('aria-expanded')).toBe('true');
  });

  it('мышь мимо имени закрывает, на имени открывает — с той же задержкой, что в редакторе', () => {
    pointer('pointermove', frame(), 'mouse');
    act(() => { vi.advanceTimersByTime(HOVER_DELAY_MS - 1); });
    expect(card()).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(card()).toBeNull();

    pointer('pointermove', name(), 'mouse');
    wait();
    expect(card()).not.toBeNull();
  });

  it('мышь на карточке её не закрывает', () => {
    pointer('pointermove', frame(), 'mouse');
    pointer('pointermove', card()!.querySelector('button')!, 'mouse');
    wait();
    expect(card()).not.toBeNull();
  });

  it('мышь ушла из окна — карточка сразу снова открыта', () => {
    pointer('pointermove', frame(), 'mouse');
    wait();
    pointer('pointerout', frame(), 'mouse', document.body);
    expect(card()).not.toBeNull();
  });

  it('касание имени открывает карточку и не уводит в демо', () => {
    escape(frame());
    expect(card()).toBeNull();
    tap(name());
    expect(card()).not.toBeNull();
    // После касания браузер шлёт pointerout: карточка от него не меняется.
    pointer('pointerout', frame(), 'touch', document.body);
    wait();
    expect(card()).not.toBeNull();
    expect(path).toBe('/');
  });

  it('нажатие на окно мимо имени открывает редактор в демо', () => {
    tap(openDemo());
    expect(path).toBe('/demo');
    expect(search).toBe('');
  });

  it('с клавиатуры имя открывает, Escape закрывает', () => {
    escape(frame());
    expect(card()).toBeNull();
    click(name()); // Enter и пробел на кнопке браузер превращает в click
    expect(card()).not.toBeNull();
    escape(name());
    expect(card()).toBeNull();
  });

  it('первая карточка стоит без анимации, открытая заново появляется с ней', () => {
    expect((card() as HTMLElement).style.animation).toBe('');
    escape(frame());
    tap(name());
    expect((card() as HTMLElement).style.animation).toContain('toast-in');
  });

  it('«Открыть карточку» ведёт на карточку героя в демо', () => {
    click(card()!.querySelector('button')!);
    expect(path).toBe('/demo');
    expect(search).toBe('?view=characters');
  });

  it('картинка объявлена с размерами и приоритетом, для узкого экрана — свой снимок', () => {
    const img = host.querySelector('img')!;
    expect(img.getAttribute('alt')).toBeTruthy();
    expect(img.getAttribute('width')).toBe(String(HERO_CAPTURE.desktop.width));
    expect(img.getAttribute('height')).toBe(String(HERO_CAPTURE.desktop.height));
    expect(img.getAttribute('fetchpriority')).toBe('high');
    const source = host.querySelector('source')!;
    expect(source.getAttribute('media')).toBe('(max-width: 639px)');
    expect(source.getAttribute('srcset')).toBe(HERO_CAPTURE.phone.src);
  });

  it('координаты обоих кадров заданы переменными: выбирает только CSS', () => {
    const { desktop, phone } = HERO_CAPTURE;
    expect(frame().style.getPropertyValue('--name-x-d')).toBe(`${(desktop.name.x / desktop.width) * 100}%`);
    expect(frame().style.getPropertyValue('--name-x-p')).toBe(`${(phone.name.x / phone.width) * 100}%`);
    expect(frame().style.getPropertyValue('--card-y-d')).toBe(`${(desktop.card.y / desktop.height) * 100}%`);
    expect(frame().style.getPropertyValue('--card-y-p')).toBe(`${(phone.card.y / phone.height) * 100}%`);
  });

  it('окно тёмное при любой теме посетителя', () => {
    expect(frame().getAttribute('data-theme')).toBe('dark');
  });
});

describe('снимок из пререндера (G-16)', () => {
  const DATA = 'data:image/webp;base64,UklGRg==';
  const phoneSrc = () => host.querySelector('source')!.getAttribute('srcset');

  it('телефонный кадр берётся из пререндера: по адресу он качался бы заново и окно мигнуло бы пустым', () => {
    const layer = document.createElement('div');
    layer.id = 'prerender';
    layer.innerHTML = `<div class="lnd-hero-frame"><picture><source media="(max-width: 639px)" srcset="${DATA}"></picture></div>`;
    document.body.prepend(layer);
    act(() => root.unmount());
    root = createRoot(host);
    act(() => {
      root.render(createElement(MemoryRouter, null, createElement(LandingHeroEditor)));
    });
    layer.remove();
    expect(phoneSrc()).toBe(DATA);
  });

  it('без пререндера остаётся обычный адрес', () => {
    expect(phoneSrc()).toBe(HERO_CAPTURE.phone.src);
  });
});
