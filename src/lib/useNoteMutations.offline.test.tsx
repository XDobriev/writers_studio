// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DragEndEvent } from '@dnd-kit/core';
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
import { useErrorState } from './useErrorState';
import { QUERY_KEYS } from './queries';
import { clearOfflineStore, getOutboxItem } from './offlineStore';
import { offlineNotes } from './offlineEntities';

let root: Root;
let container: HTMLDivElement;
let qc: QueryClient;
let api: ReturnType<typeof useNoteMutations>;
const setErrorMock = vi.fn();
let shown: string | null;
let pageError: (message: string) => void;

function Harness() {
  const state = useErrorState();
  shown = state.error;
  pageError = state.setError;
  api = useNoteMutations({ bookId: 'b1', userId: 'u1', setError: (m, source) => { setErrorMock(m); state.setError(m, source); }, clearFailure: state.clearFailure });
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

  const list = () => qc.getQueryData<Note[]>(QUERY_KEYS.notes('b1'))!;
  it.each([
    ['добавить', () => api.onAdd('idea', 'Мысль')],
    ['изменить', () => api.onUpdate('srv-note-1', 'idea', 'Другой текст')],
    ['удалить', async () => api.onDelete('srv-note-1')],
    ['переставить', () => api.onReorder([...list(), { ...list()[0], id: 'srv-note-2' }], { active: { id: 'srv-note-1' }, over: { id: 'srv-note-2' } } as DragEndEvent)],
  ])('%s: новая попытка снимает прошлое «не сохранилась», но не уведомление, где искать сохранённый текст', async (_, attempt) => {
    setOnline(true);
    updateNoteMock.mockRejectedValueOnce(Object.assign(new Error('timeout'), { code: '57014' }));
    await act(async () => { await api.onUpdate('srv-note-1', 'idea', 'Правка'); });
    expect(shown).not.toBeNull();
    setOnline(false);
    await act(async () => { await attempt(); });
    expect(shown).toBeNull();
    setOnline(true); // без сети любое сообщение страницы читалось бы «нет соединения»
    act(() => pageError('Текст сохранён свободной сценой «Копия»'));
    setOnline(false);
    await act(async () => { await attempt(); });
    expect(shown).toContain('Копия');
  });

  it('пустая заметка — не попытка: сообщение о прошлой остаётся', async () => {
    setOnline(true);
    updateNoteMock.mockRejectedValueOnce(Object.assign(new Error('timeout'), { code: '57014' }));
    await act(async () => { await api.onUpdate('srv-note-1', 'idea', 'Правка'); });
    await act(async () => { await api.onAdd('idea', '  '); });
    expect(shown).not.toBeNull();
  });
});
