// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorHybrid } from './EditorHybrid';
import type { ChapterMeta } from '../lib/chapters';
import type { Book } from '../lib/supabase';

// Кэш сообщает о правке позже события ввода: до этого поле не должно возвращаться к прежнему названию.
vi.mock('./RichEditor', () => ({ stripSoftHyphensFromHtml: (html: string) => html, RichEditor: () => null }));
vi.mock('./Chrome', () => ({ RailNav: () => null, Sidebar: () => null }));
vi.mock('./StatusBar', () => ({ StatusBar: () => null }));
vi.mock('./RightPanel', () => ({ RightPanel: () => null }));
vi.mock('./EditorToolbar', () => ({ EditorToolbar: () => null, ModeSegment: () => null }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: null }) }));

const chapter = { id: 'ch-1', book_id: 'b-1', title: 'Глава 1', position: 0, words: 0, status: 'draft' } as ChapterMeta;
const wait = (ms: number) => act(() => new Promise<void>((r) => { setTimeout(r, ms); }));

/** Как страница редактора: новое название приходит в поле отдельной задачей. */
function Page() {
  const [title, setTitle] = useState(chapter.title);
  const current = { ...chapter, title };
  return (
    <EditorHybrid book={{ id: 'b-1', title: 'Книга' } as Book} chapters={[current]} activeChapter={current}
      activeContent="<p>текст</p>" activeContentReady onTitleChange={(next) => { setTimeout(() => setTitle(next), 0); }} />
  );
}

describe('EditorHybrid — набор названия главы', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(async () => {
    window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    await act(async () => root.render(
      <QueryClientProvider client={new QueryClient()}><MemoryRouter><Page /></MemoryRouter></QueryClientProvider>,
    ));
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  const field = () => container.querySelector<HTMLTextAreaElement>('textarea.sheet-title')!;
  const type = (value: string) => act(() => {
    field().focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });

  it('набранное остаётся в поле, пока страница не передала новое название', async () => {
    type('Ночь у моря');
    expect(field().value).toBe('Ночь у моря');
    await wait(5);
    expect(field().value).toBe('Ночь у моря');
  });

  it('«Вернуть номер» меняет и поле, из которого курсор ещё не ушёл', async () => {
    type('Ночь у моря');
    await wait(5);
    await wait(700); // пояснение появляется, когда набор остановился
    const restore = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Вернуть номер'))!;
    act(() => restore.click());
    expect(field().value).toBe('Глава 1. Ночь у моря');
  });
});
