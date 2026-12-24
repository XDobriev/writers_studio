// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Note } from './notes';

const createNoteMock = vi.fn();
const updateNoteMock = vi.fn();
const deleteNoteMock = vi.fn();

vi.mock('./notes', async (orig) => ({
  ...(await orig<typeof import('./notes')>()),
  createNote: (...args: unknown[]) => createNoteMock(...args),
  updateNote: (...args: unknown[]) => updateNoteMock(...args),
  deleteNote: (...args: unknown[]) => deleteNoteMock(...args),
}));

import { useNoteMutations } from './useNoteMutations';
import { QUERY_KEYS } from './queries';
import { clearOfflineStore, getOutboxItem } from './offlineStore';
import { offlineNotes } from './offlineEntities';

let root: Root;
let container: HTMLDivElement;
let qc: QueryClient;
let api: ReturnType<typeof useNoteMutations>;
const setErrorMock = vi.fn();

function Harness() {
  api = useNoteMutations({ bookId: 'b1', userId: 'u1', setError: setErrorMock });
  return null;
}

function setOnline(online: boolean): void {
  Object.defineProperty(navigator, 'onLine', {
    value: online,
    configurable: true,
    writable: true,
  });
}

beforeEach(async () => {
  await clearOfflineStore();
  createNoteMock.mockReset();
  setErrorMock.mockReset();
  updateNoteMock.mockReset();
  deleteNoteMock.mockReset();
  setOnline(false);
  qc = new QueryClient();
  qc.setQueryData<Note[]>(QUERY_KEYS.notes('b1'), [
    {
      id: 'srv-note-1',
      book_id: 'b1',
      user_id: 'u1',
      chapter_id: null,
      kind: 'idea',
      text: 'Серверная заметка',
      custom_label: null,
      custom_color: null,
      position: 0,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ]);
  container = document.createElement('div');
  root = createRoot(container);
  act(() => {
    root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness)));
  });
});

afterEach(() => {
  act(() => root.unmount());
  setOnline(true);
});

describe('useNoteMutations (офлайн)', () => {
  it('создаёт, обновляет и удаляет заметку в офлайне через outbox без сетевых запросов', async () => {
    let created: Note | undefined;
    await act(async () => {
      created = await api.onAdd('todo', 'Проверить хронологию', undefined, undefined, 'ch-1');
    });
    expect(created).toBeDefined();
    expect(createNoteMock).not.toHaveBeenCalled();

    const id = created!.id;
    const queuedCreate = await getOutboxItem(offlineNotes.key(id));
    expect(queuedCreate?.kind).toBe('note_create');

    // Обновление офлайн-созданной заметки схлопывается в note_create
    await act(async () => {
      await api.onUpdate(id, 'important', 'Проверить хронологию в главе 1');
    });
    expect(updateNoteMock).not.toHaveBeenCalled();
    const merged = await getOutboxItem(offlineNotes.key(id));
    expect(merged?.kind).toBe('note_create');
    if (merged?.kind === 'note_create') {
      expect(merged.payload.kind).toBe('important');
      expect(merged.payload.text).toBe('Проверить хронологию в главе 1');
    }

    // Удаление офлайн-созданной заметки аннулирует note_create
    await act(async () => {
      api.onDelete(id);
      await Promise.resolve();
    });
    expect(deleteNoteMock).not.toHaveBeenCalled();
    expect(await getOutboxItem(offlineNotes.key(id))).toBeNull();

    // Удаление серверной заметки в офлайне ставит note_delete
    await act(async () => {
      api.onDelete('srv-note-1');
      await Promise.resolve();
    });
    expect((await getOutboxItem(offlineNotes.key('srv-note-1')))?.kind).toBe('note_delete');
  });

  it('сервер отклонил заметку: автор видит причину, а не «Неизвестная ошибка»', async () => {
    setOnline(true);
    createNoteMock.mockRejectedValueOnce({ code: 'XX000', message: 'internal error' });
    await act(async () => { await api.onAdd('idea', 'Мысль'); });
    expect(setErrorMock).toHaveBeenLastCalledWith('Заметка не сохранилась. Попробуйте ещё раз.');

    createNoteMock.mockRejectedValueOnce({ code: '42501', message: 'new row violates row-level security policy' });
    await act(async () => { await api.onAdd('idea', 'Мысль'); });
    expect(setErrorMock).toHaveBeenLastCalledWith(expect.stringContaining('Нет доступа к этим данным'));
  });
});
