// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { LeadsPanel } from './LeadsPanel';
import type { AdminLead } from '../../lib/leads';

const lead = (id: string, daysAgo: number, over: Partial<AdminLead> = {}): AdminLead => ({
  id, email: `${id}@example.test`, created_at: new Date(Date.now() - daysAgo * 86_400_000).toISOString(), signup_source: null,
  confirmed: true, has_text: false, activated: false, returned: false, trial: false, trial_auto: false, checkout: false, paid: false,
  own_book: false, imported: false, edited: false, has_hero: false, linked: false, back_next_day: false, back_week: false, back_later: false,
  days_since_start: null, ...over,
});

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); });

const render = (data: AdminLead[] | null) => act(() => {
  root.render(createElement(MemoryRouter, null, createElement(LeadsPanel, { data })));
});
const rows = (region: string) => Array.from(container.querySelectorAll(`[aria-label="${region}"] tbody tr`), (tr) => Array.from(tr.children, (c) => c.textContent));

it('показывает каналы, шаги и последние регистрации', () => {
  render([
    lead('new', 1, { signup_source: { source: 'vk', campaign: 'word', landing: '/demo', tz: 'Asia/Almaty' }, has_text: true }),
    lead('old', 20),
  ]);
  expect(rows('Шаги по каналам')[1]).toEqual(['VK', '1', '1 · 100%', '1 · 100%', '0', '0', 'рано', '0', '0', '0']);
  expect(rows('Шаги по каналам')[0][6]).toBe('0 из 1');
  const [first] = rows('Последние регистрации');
  expect(first.slice(2)).toEqual(['VK', 'word', '/demo', 'Казахстан', 'Текст · первая неделя']);
  expect(container.querySelector('a[href="/admin/users/new"]')).not.toBeNull();
});

it('период по умолчанию — 30 дней, «Всё время» показывает старых', () => {
  render([lead('old', 200)]);
  expect(container.textContent).toContain('За этот период регистраций не было');
  const all = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Всё время')!;
  act(() => all.click());
  expect(all.getAttribute('aria-pressed')).toBe('true');
  expect(rows('Последние регистрации')).toHaveLength(1);
});

it('пока данных нет — «Загрузка…», а не нули', () => {
  render(null);
  expect(container.textContent).toBe('Загрузка…');
});

it('работа со своей рукописью: возвраты с ожиданием, без начавших — прочерк', () => {
  render([
    lead('fresh', 3, { signup_source: { source: 'vk' }, own_book: true, imported: true, days_since_start: 3 }),
    lead('back', 5, { signup_source: { source: 'vk' }, own_book: true, edited: true, back_week: true, days_since_start: 5 }),
    lead('idle', 5),
  ]);
  const [all, vk, unknown] = rows('Работа со своей рукописью');
  expect(all.slice(0, 7)).toEqual(['Все каналы', '2 · 67%', '1 · 33%', '1 из 2 · ждём 1', '0 из 2', '1 из 2 · ждём 1', '0 из 2 · ждём 2']);
  expect(vk[1]).toBe('2 · 100%');
  expect(unknown.slice(1, 5)).toEqual(['0', '0', '—', '—']);
});
