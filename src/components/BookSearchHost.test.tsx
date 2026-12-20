// @vitest-environment jsdom
// Ctrl+F в редакторе принадлежит поиску по книге: и повтор клавиши не должен открыть поиск браузера.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { closeBookSearch } from '../lib/bookSearchStore';
import BookSearchHost from './BookSearchHost';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: {}, isOfflineSession: false }) }));
vi.mock('./BookSearchDialog', () => ({ default: () => null }));

let root: Root | null = null;
afterEach(() => { act(() => { closeBookSearch(); root?.unmount(); }); root = null; });

async function open(path: string) {
  root = createRoot(document.createElement('div'));
  await act(async () => {
    root!.render(<MemoryRouter initialEntries={[path]}><BookSearchHost /></MemoryRouter>);
  });
}

async function press(init: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', { code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true, ...init });
  await act(async () => { document.body.dispatchEvent(event); });
  return event.defaultPrevented;
}

describe('BookSearchHost: Ctrl+F', () => {
  it('удержание клавиши не отдаёт её браузеру', async () => {
    await open('/books/b1/editor');

    expect(await press({})).toBe(true);
    expect(await press({ repeat: true })).toBe(true);
  });

  it('вне редактора простой Ctrl+F остаётся поиском браузера', async () => {
    await open('/books/b1/outline');

    expect(await press({})).toBe(false);
    expect(await press({ repeat: true })).toBe(false);
  });
});
