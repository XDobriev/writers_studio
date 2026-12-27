// @vitest-environment jsdom
// Книга по ссылке не открылась: сбой можно повторить, а битая ссылка так и называется.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../lib/supabase', () => ({ supabase: { rpc } }));
vi.mock('../lib/auth', () => ({ translateAuthError: (m: string) => m }));
vi.mock('../lib/usePageMeta', () => ({ usePageMeta: () => {} }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));

import ShareBook from './ShareBook';

let root: Root;
let host: HTMLDivElement;
const mount = () => act(async () => {
  root.render(
    <MemoryRouter initialEntries={['/share/t']}>
      <Routes><Route path="/share/:token" element={<ShareBook />} /></Routes>
    </MemoryRouter>,
  );
});
const retry = () => [...host.querySelectorAll('button')].find(b => b.textContent === 'Повторить');

beforeEach(() => { rpc.mockReset(); host = document.createElement('div'); root = createRoot(host); });
afterEach(() => act(() => root.unmount()));

describe('книга по ссылке не открылась', () => {
  it('после сбоя «Повторить» загружает книгу', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'internal error' } });
    await mount();
    expect(host.textContent).toContain('Не удалось загрузить книгу');

    rpc.mockResolvedValueOnce({
      data: { book: { title: 'Книга' }, chapters: [{ id: 'c1', title: 'Глава', position: 0, content: '<p>Начало</p>', words: 1 }] },
      error: null,
    });
    await act(async () => retry()!.click());
    expect(host.querySelector('.tiptap')!.textContent).toBe('Начало');
  });

  it.each([
    ['база не успела', { code: '57014', message: 'canceling statement due to statement timeout' }, 'Сервер не успел ответить', false],
    ['сбой сервера', { code: 'XX000', message: 'internal error' }, 'Сервер не ответил. Попробуйте ещё раз.', false],
    ['связь пропала', { code: '', message: 'TypeError: Failed to fetch' }, 'Нет соединения с сервером', true],
  ])('%s: называет настоящую причину', async (_kind, error, reason, blamesInternet) => {
    rpc.mockResolvedValue({ data: null, error });
    await mount();
    expect(host.textContent).toContain(reason);
    expect(host.textContent!.includes('Проверьте интернет')).toBe(blamesInternet);
  });

  it('обрезанная ссылка — недействительная, а не сбой', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '22P02', message: 'invalid input syntax for type uuid' } });
    await mount();
    expect(host.textContent).toContain('Ссылка недействительна');
    expect(retry()).toBeUndefined();
  });
});
