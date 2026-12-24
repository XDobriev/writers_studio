// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { EMPTY_SHEET } from '../lib/characterSheet';
import { planLimits } from '../lib/profiles';
import type { Book } from '../lib/supabase';

const { saveHero, counts } = vi.hoisted(() => ({ saveHero: vi.fn(), counts: vi.fn() }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/heroToBook', () => ({ saveHeroToBook: saveHero }));
vi.mock('../lib/books', () => ({ getBookContentCounts: counts }));

import { SaveHeroModal } from './SaveHeroModal';

const book = (id: string, title: string) => ({ id, title }) as Book;
const draft = { sheet: { ...EMPTY_SHEET, name: 'Марта' }, full: false, heroId: 'h', bookId: 'b', saveRequested: true };
const planLimit = Object.assign(new Error('plan_limit'), { code: 'P0001' });

let root: Root;
let host: HTMLDivElement;
let props: ComponentProps<typeof SaveHeroModal>;
const text = () => document.body.textContent!;
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label);
const click = (label: string) => act(async () => { button(label)!.click(); });
const options = () => [...document.querySelectorAll('option')].map((o) => o.textContent);

async function mount(over: Partial<typeof props>) {
  props = {
    draft, userId: 'u', books: [], limits: planLimits(false), cover: 'c',
    onClose: vi.fn(), onSaved: vi.fn(), onFailed: vi.fn(), onNeedUpgrade: vi.fn(), ...over,
  };
  await act(async () => { root.render(createElement(SaveHeroModal, props)); });
}
async function title(value: string) {
  const input = document.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  saveHero.mockReset().mockResolvedValue({ hero: { id: 'h', book_id: 'b' }, book: null });
  counts.mockReset().mockResolvedValue({ characters: 1 });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('куда сохранить героя', () => {
  it('без книг просит название и создаёт только после подтверждения', async () => {
    await mount({});
    expect(document.querySelector('select')).toBeNull();
    await click('Сохранить героя');
    expect(text()).toContain('Впишите название книги');
    expect(saveHero).not.toHaveBeenCalled();
    await title('Маяк');
    await click('Сохранить героя');
    expect(saveHero).toHaveBeenCalledWith({ userId: 'u', draft, target: { title: 'Маяк', cover: 'c' } });
    expect(props.onSaved).toHaveBeenCalledOnce();
  });

  it('на Free предлагает свою книгу, но не вторую новую', async () => {
    await mount({ books: [book('b1', 'Роман')] });
    expect(options()).toEqual(['Роман']);
    await click('Сохранить героя');
    expect(saveHero.mock.calls[0][0].target).toEqual({ bookId: 'b1' });
  });

  it('на Pro можно выбрать новую книгу', async () => {
    await mount({ books: [book('b1', 'Роман'), book('b2', 'Повесть')], limits: planLimits(true) });
    expect(options()).toEqual(['Роман', 'Повесть', 'Новая книга']);
    await act(async () => {
      const select = document.querySelector('select')!;
      select.value = 'new';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(document.querySelector('input')).not.toBeNull();
    expect(counts).not.toHaveBeenCalled();
  });

  it('о трёх занятых местах говорит заранее и не даёт сохранить', async () => {
    counts.mockResolvedValue({ characters: 3 });
    await mount({ books: [book('b1', 'Роман')] });
    expect(text()).toContain('уже 3 героя');
    expect(button('Сохранить героя')).toBeUndefined();
    expect(button('Скачать DOCX')).toBeDefined();
    await click('Подробнее о Pro');
    expect(props.onNeedUpgrade).toHaveBeenCalled();
  });

  it('лимит, о котором узнали только от сервера, показан так же', async () => {
    counts.mockRejectedValue(new Error('Failed to fetch'));
    saveHero.mockRejectedValueOnce(planLimit);
    await mount({ books: [book('b1', 'Роман')] });
    await click('Сохранить героя');
    expect(text()).toContain('уже 3 героя');
    expect(props.onSaved).not.toHaveBeenCalled();
  });

  it('при сбое окно остаётся, причина видна, повтор идёт с тем же черновиком', async () => {
    saveHero.mockRejectedValueOnce(new Error('Failed to fetch'));
    await mount({});
    await title('Маяк');
    await click('Сохранить героя');
    expect(text()).toContain('Нет соединения с сервером');
    expect(props.onFailed).toHaveBeenCalledOnce();
    expect(document.querySelector('input')!.value).toBe('Маяк');
    await click('Сохранить героя');
    expect(saveHero.mock.calls[1][0].draft).toBe(saveHero.mock.calls[0][0].draft);
    expect(props.onSaved).toHaveBeenCalledOnce();
  });
});
