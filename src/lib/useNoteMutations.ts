import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { arrayMove } from '@dnd-kit/sortable';
import type { DragEndEvent } from '@dnd-kit/core';
import { createNote, updateNote, deleteNote, reorderNotes, type Note, type NoteKind } from './notes';
import { QUERY_KEYS } from './queries';
import { newClientUuid } from './offlineStore';
import { offlineNotes } from './offlineEntities';
import { isNavigatorOffline } from './useOnlineStatus';

interface UseNoteMutationsOptions {
  bookId: string | undefined;
  userId?: string;
  setError: (msg: string) => void;
}

export function useNoteMutations({ bookId, userId, setError }: UseNoteMutationsOptions) {
  const queryClient = useQueryClient();
  const addingRef = useRef(false);
  const updatingRef = useRef<Set<string>>(new Set());
  const [isSaving, setIsSaving] = useState(false);

  const onAdd = useCallback(async (
    kind: NoteKind,
    text: string,
    customLabel?: string,
    customColor?: string,
    chapterId?: string,
  ): Promise<Note | undefined> => {
    const trimmed = text.trim();
    if (addingRef.current || !bookId || !trimmed) return;
    addingRef.current = true;
    setIsSaving(true);
    try {
      if (isNavigatorOffline()) {
        const payload = {
          id: newClientUuid(),
          kind,
          text: trimmed,
          position: 0,
          custom_label: kind === 'custom' ? (customLabel ?? null) : null,
          custom_color: kind === 'custom' ? (customColor ?? null) : null,
          chapter_id: chapterId ?? null,
        };
        const localNote: Note = offlineNotes.toRow(payload, {
          bookId,
          userId: userId ?? '',
          createdAt: new Date().toISOString(),
        });
        queryClient.setQueryData<Note[]>(QUERY_KEYS.notes(bookId), (prev) => [localNote, ...(prev ?? [])]);
        await offlineNotes.queueCreate(bookId, payload);
        return localNote;
      }

      const note = await createNote(bookId, kind, trimmed, customLabel, customColor, chapterId, { userId });
      queryClient.setQueryData<Note[]>(QUERY_KEYS.notes(bookId), (prev) => [note, ...(prev ?? [])]);
      return note;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка');
    } finally {
      addingRef.current = false;
      setIsSaving(false);
    }
  }, [bookId, userId, queryClient, setError]);

  const onUpdate = useCallback(async (
    id: string,
    kind: NoteKind,
    text: string,
    customLabel?: string,
    customColor?: string,
  ): Promise<Note | undefined> => {
    const trimmed = text.trim();
    if (updatingRef.current.has(id) || !bookId || !trimmed) return;
    updatingRef.current.add(id);
    setIsSaving(true);
    try {
      if (isNavigatorOffline() || offlineNotes.isQueuedSync(id)) {
        const custom_label = kind === 'custom' ? (customLabel ?? null) : null;
        const custom_color = kind === 'custom' ? (customColor ?? null) : null;
        let updatedLocal: Note | undefined;
        queryClient.setQueryData<Note[]>(QUERY_KEYS.notes(bookId), (prev) =>
          (prev ?? []).map((n) => {
            if (n.id !== id) return n;
            updatedLocal = { ...n, kind, text: trimmed, custom_label, custom_color };
            return updatedLocal;
          }),
        );
        await offlineNotes.queueUpdate(bookId, id, { patch: { kind, text: trimmed, custom_label, custom_color } });
        return updatedLocal;
      }

      const updated = await updateNote(id, kind, trimmed, customLabel, customColor);
      queryClient.setQueryData<Note[]>(QUERY_KEYS.notes(bookId), (prev) =>
        prev?.map((n) => (n.id === id ? updated : n)) ?? [],
      );
      return updated;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка');
    } finally {
      updatingRef.current.delete(id);
      setIsSaving(false);
    }
  }, [bookId, queryClient, setError]);

  const onDelete = useCallback((id: string) => {
    if (!bookId) return;
    queryClient.setQueryData<Note[]>(QUERY_KEYS.notes(bookId), (prev) => prev?.filter((n) => n.id !== id) ?? []);
    if (isNavigatorOffline() || offlineNotes.isQueuedSync(id)) {
      void offlineNotes.queueDelete(bookId, id);
      return;
    }
    deleteNote(id).catch((e: unknown) => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.notes(bookId) });
      setError(e instanceof Error ? e.message : 'Не удалось удалить заметку');
    });
  }, [bookId, queryClient, setError]);

  const onReorder = useCallback(async (notes: Note[], event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || !bookId || active.id === over.id) return;

    const oldIndex = notes.findIndex((n) => n.id === active.id);
    const newIndex = notes.findIndex((n) => n.id === over.id);
    const reordered = arrayMove(notes, oldIndex, newIndex).map((n, i) => ({ ...n, position: i }));

    queryClient.setQueryData<Note[]>(QUERY_KEYS.notes(bookId), reordered);
    if (isNavigatorOffline()) return;
    try {
      await reorderNotes(reordered.map((n) => ({ id: n.id, position: n.position })));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка');
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.notes(bookId) });
    }
  }, [bookId, queryClient, setError]);

  return { isSaving, onAdd, onUpdate, onDelete, onReorder };
}
