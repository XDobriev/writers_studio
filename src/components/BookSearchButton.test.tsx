// @vitest-environment jsdom
// «Поиск по книге» — лупа в тулбаре редактора; в навигации его нет.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { closeBookSearch, useBookSearchOpen } from '../lib/bookSearchStore';

vi.mock('../lib/supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));
vi.mock('../lib/useUserDisplay', () => ({ useUserDisplay: () => ({ displayName: 'Автор', initials: 'А', avatarUrl: null }) }));
vi.mock('./SettingsModal', () => ({ SettingsModal: () => null }));
vi.mock('./Sidebar', () => ({ Sidebar: () => null }));

import { SidebarNav } from './Sidebar/SidebarNav';
import { RailNav } from './RailNav';
import { MobileSidebarDrawer } from './MobileSidebarDrawer';
import { EditorToolbar } from './EditorToolbar';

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

const button = () => [...el.querySelectorAll('button, a')].find((n) =>
  /Поиск по книге/.test(`${n.getAttribute('aria-label')} ${n.textContent}`)) as HTMLButtonElement | undefined;

const toolbar = (search?: boolean) => createElement(EditorToolbar, { editor: null, mode: 'studio' as const, setMode: () => {}, search });

beforeEach(() => {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
});

afterEach(async () => {
  await act(async () => { closeBookSearch(); root.unmount(); });
  el.remove();
});

describe('поиск по книге в интерфейсе', () => {
  it('лупа в тулбаре открывает поиск и не уводит курсор из текста', async () => {
    await mount(toolbar(true));
    expect(button()!.title).toBe('Поиск по книге (Ctrl + F)');
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => { button()!.dispatchEvent(down); });
    expect(down.defaultPrevented).toBe(true);
    await act(async () => button()!.click());
    expect(searching).toBe(true);
  });

  it('там, где искать нечем (демо), лупы нет', async () => {
    await mount(toolbar());
    expect(button()).toBeUndefined();
  });

  it('в боковой панели и на узкой полосе поиска нет', async () => {
    await mount(createElement(SidebarNav, { bookId: 'b1' }));
    expect(button()).toBeUndefined();
    await mount(createElement(RailNav, { bookId: 'b1' }));
    expect(button()).toBeUndefined();
  });

  // Закрытие панели и фокус поля поиска приходят в любом порядке.
  it('закрывшаяся панель не отбирает фокус у того, что открылось поверх', async () => {
    const opener = el.appendChild(document.createElement('button'));
    const field = document.body.appendChild(document.createElement('input'));
    const slot = el.appendChild(document.createElement('div'));
    const panel = createRoot(slot);
    const show = (open: boolean) => act(async () => {
      panel.render(createElement(MemoryRouter, null, createElement(MobileSidebarDrawer, { open, onClose: () => {} })));
    });
    opener.focus();
    await show(true);
    field.focus();
    await show(false);
    expect(document.activeElement).toBe(field);

    // Ничего не открылось — фокус, как и раньше, возвращается к кнопке.
    opener.focus();
    await show(true);
    await show(false);
    expect(document.activeElement).toBe(opener);
    act(() => panel.unmount());
    field.remove();
  });
});
