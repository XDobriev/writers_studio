// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { EMPTY_SHEET } from '../lib/characterSheet';
import type { HeroDraft } from '../lib/pendingHero';

const { save, load, trackGoal } = vi.hoisted(() => ({ save: vi.fn(), load: vi.fn(), trackGoal: vi.fn() }));
vi.mock('../lib/pendingHero', () => ({ savePendingHero: save, loadPendingHero: load }));
vi.mock('../lib/analytics', () => ({ trackGoal }));

import { NameGenerator } from './NameGenerator';

const draft = (sheet: Partial<HeroDraft['sheet']>): HeroDraft => ({
  sheet: { ...EMPTY_SHEET, ...sheet }, full: true, heroId: 'h1', bookId: 'b1', saveRequested: false,
});
let root: Root;
let host: HTMLDivElement;
const writeText = vi.fn();
const Where = () => {
  const { pathname, search, state } = useLocation();
  return createElement('i', { id: 'where', 'data-hero-saved': state?.heroSaved }, pathname + search);
};
const where = () => host.querySelector('#where')!.textContent;
const names = () => [...host.querySelectorAll('.ngen__list button')].map((b) => b.textContent!);
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label);
const click = (label: string) => act(async () => { button(label)!.click(); });
const pickFirst = async () => { const [name] = names(); await click(name); return name; };
async function type(value: string) {
  const el = host.querySelector<HTMLInputElement>('#ngen-heroes')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
/** Пауза в наборе, после которой герои учитываются. */
const pause = () => act(async () => { await new Promise((r) => setTimeout(r, 700)); });
async function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(MemoryRouter, null, createElement(NameGenerator), createElement(Where))); });
}

beforeEach(async () => {
  save.mockReset().mockResolvedValue(true);
  load.mockReset().mockResolvedValue(null);
  trackGoal.mockReset();
  writeText.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  await mount();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe('окно генератора имён', () => {
  it('первый список одинаковый при каждом открытии: пререндер не подменяется на глазах', async () => {
    const first = names();
    expect(first).toHaveLength(12);
    act(() => root.unmount());
    host.remove();
    await mount();
    expect(names()).toEqual(first);
  });

  it('«Ещё имена» даёт новый список, вид и пол меняют его', async () => {
    const first = names();
    await click('Ещё имена');
    expect(names().filter((n) => first.includes(n))).toEqual([]);
    await click('Русские');
    expect(names().every((n) => /(?:а|ая)$/.test(n) && n.includes(' '))).toBe(true);
    await act(async () => { host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
    expect(names().some((n) => n.includes(' '))).toBe(false);
  });

  it('словарь кончился: список всё равно полный', async () => {
    await click('Русские');
    await act(async () => { host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
    for (let i = 0; i < 10; i++) {
      await click('Ещё имена');
      expect(names()).toHaveLength(12);
    }
  });

  it('герои книги убирают только похожие имена, остальные остаются на экране', async () => {
    const first = names();
    const letter = first[0][0];
    await type(first[0]);
    await pause();
    expect(names()).toHaveLength(12);
    expect(names().some((n) => n[0] === letter)).toBe(false);
    expect(names().filter((n) => first.includes(n)).length).toBeGreaterThan(5);
    expect(host.textContent).toContain('Похожие имена и те же первые буквы убраны');
  });

  it('недописанное имя героя список не трогает', async () => {
    const first = names();
    const name = await pickFirst();
    await type(first[0].slice(0, 2));
    expect(names()).toEqual(first);
    await type('Щукарь');
    await pause();
    expect(names()).toEqual(first);
    expect(button(name)!.getAttribute('aria-pressed')).toBe('true');
  });

  it('у городов нет пола, героев и анкеты, есть копирование', async () => {
    await click('Города');
    expect(button('Женские')).toBeUndefined();
    expect(host.querySelector('#ngen-heroes')).toBeNull();
    const name = await pickFirst();
    expect(button('Сохранить в книгу')).toBeUndefined();
    await click('Скопировать');
    expect(writeText).toHaveBeenCalledWith(name);
    expect(button('Скопировано')).toBeDefined();
  });

  it('«Сохранить в книгу» передаёт героя полке, «Заполнить анкету» открывает анкету', async () => {
    const name = await pickFirst();
    await click('Сохранить в книгу');
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ sheet: { ...EMPTY_SHEET, name }, saveRequested: true }));
    expect(where()).toBe('/login?tab=signup');
    expect(host.querySelector('#where[data-hero-saved="true"]')).not.toBeNull();
    await click('Заполнить анкету');
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ saveRequested: false }));
    expect(where()).toBe('/anketa-personazha');
  });

  it('анкета без имени получает его и сохраняет ответы', async () => {
    load.mockResolvedValue(draft({ gap: 'Собрала чемодан' }));
    const name = await pickFirst();
    await click('Заполнить анкету');
    expect(save).toHaveBeenCalledWith({ ...draft({ gap: 'Собрала чемодан', name }) });
  });

  it('чужого героя в анкете не стирает без вопроса', async () => {
    load.mockResolvedValue(draft({ name: 'Марта', gap: 'Собрала чемодан' }));
    const name = await pickFirst();
    await click('Заполнить анкету');
    expect(save).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain('В анкете уже есть Марта');
    expect(document.querySelector('[role="alertdialog"]')!.closest('.ym-hide-content')).not.toBeNull();
    await click('Отмена');
    expect(save).not.toHaveBeenCalled();
    await click('Заполнить анкету');
    await click('Начать новую');
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ sheet: { ...EMPTY_SHEET, name } }));
    expect(save.mock.calls[0][0].heroId).not.toBe('h1');
  });

  it('сбой показан в прилипшей панели с кнопками, а следующий выбор его убирает', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'));
    await pickFirst();
    await click('Скопировать');
    const alert = host.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('Браузер не дал скопировать имя');
    expect(alert.closest('.ngen__chosen--on')).not.toBeNull();

    await click(names()[1]);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('панель выбранного имени прилипает над баннером куки, а не под ним', () => {
    const css = readFileSync('src/styles/name-generator.css', 'utf8');
    expect(css).toMatch(/\.ngen__chosen--on \{[^}]*bottom: var\(--cookie-banner-space, 0px\)/);
  });

  it('хранилища нет: объясняет и никуда не уводит', async () => {
    save.mockResolvedValue(false);
    await pickFirst();
    await click('Сохранить в книгу');
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('не дал запомнить имя');
    expect(where()).toBe('/');
  });
});
