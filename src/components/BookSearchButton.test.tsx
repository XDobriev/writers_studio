// @vitest-environment jsdom
// Кнопки «Поиск по книге»: боковая панель, узкая полоса и выезжающая панель.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { closeBookSearch, useBookSearchOpen } from '../lib/bookSearchStore';

vi.mock('../lib/supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));
vi.mock('../lib/useUserDisplay', () => ({ useUserDisplay: () => ({ displayName: 'Автор', initials: 'А', avatarUrl: null }) }));
vi.mock('./SettingsModal', () => ({ SettingsModal: () => null }));
vi.mock('./Sidebar', () => ({ Sidebar: () => createElement(SidebarNav, { bookId: 'b1' }) }));

import { SidebarNav } from './Sidebar/SidebarNav';
import { RailNav } from './RailNav';
import { MobileSidebarDrawer } from './MobileSidebarDrawer';

let root: Root;
let el: HTMLDivElement;
let searching = false;

function Probe() {
  searching = useBookSearchOpen();
  return null;
}

async function mount(node: ReactNode) {
  await act(async () => {
    root.render(createElement(MemoryRouter, { initialEntries: ['/books/b1'] }, createElement(Probe), node));
  });
}

const button = () => el.querySelector<HTMLButtonElement>('button[aria-label="Поиск по книге"], button[data-book-search]');

beforeEach(() => {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
});

afterEach(async () => {
  await act(async () => { closeBookSearch(); root.unmount(); });
  el.remove();
});

describe('кнопка поиска по книге', () => {
  it('в боковой панели открывает поиск', async () => {
    await mount(createElement(SidebarNav, { bookId: 'b1' }));
    expect(button()!.textContent).toContain('Поиск по книге');
    await act(async () => button()!.click());
    expect(searching).toBe(true);
  });

  it('на узкой полосе открывает поиск', async () => {
    await mount(createElement(RailNav, { bookId: 'b1' }));
    await act(async () => button()!.click());
    expect(searching).toBe(true);
  });

  it('там, где искать нечем (демо), кнопки нет', async () => {
    await mount(createElement(SidebarNav, { bookId: 'b1', search: false }));
    expect(button()).toBeNull();
    await mount(createElement(RailNav, { bookId: 'b1', search: false }));
    expect(button()).toBeNull();
  });

  it('из выезжающей панели: панель закрывается', async () => {
    const onClose = vi.fn();
    await mount(createElement(MobileSidebarDrawer, { open: true, onClose }));
    await act(async () => button()!.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
