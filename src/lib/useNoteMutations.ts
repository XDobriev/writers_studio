import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { arrayMove } from '@dnd-kit/sortable';
import type { DragEndEvent } from '@dnd-kit/core';
import type { Note, NoteKind } from './notes';
import { QUERY_KEYS } from './queries';
import { toUserMessage } from './errors';
import { newClientUuid } from './offlineStore';
import { notesMutations } from './offlineAdapters';
import { useMutationEnv } from './useMutationEnv';
import type { SeenText } from './longText';

interface UseNoteMutationsOptions {
  bookId: string | undefined;
  userId?: string;
  setError: (msg: string) => void;
}

const NOT_SAVED = 'Заметка не сохранилась. Попробуйте ещё раз.';

/** Мутации заметок: правило «сеть или outbox» — в offlineMutations, здесь только намерения. */
export function useNoteMutations({ bookId, userId, setError }: UseNoteMutationsOptions) {
  const queryClient = useQueryClient();
  const env = useMutationEnv(bookId);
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
    if (addingRef.current || !env || !trimmed) return;
    addingRef.current = true;
    setIsSaving(true);
    try {
      const { row } = await notesMutations.create(env, {
        userId: userId ?? '',
        payload: {
          id: newClientUuid(),
          kind,
          text: trimmed,
          position: 0,
          custom_label: kind === 'custom' ? (customLabel ?? null) : null,
          custom_color: kind === 'custom' ? (customColor ?? null) : null,
          chapter_id: chapterId ?? null,
        },
      });
      return row;
    } catch (e) {
      setError(toUserMessage(e, NOT_SAVED));
    } finally {
      addingRef.current = false;
      setIsSaving(false);
    }
  }, [env, userId, setError]);

  const onUpdate = useCallback(async (
    id: string,
    kind: NoteKind,
    text: string,
    customLabel?: string,
    customColor?: string,
    seen?: SeenText,
  ): Promise<Note | undefined> => {
    const trimmed = text.trim();
    if (updatingRef.current.has(id) || !env || !trimmed) return;
    updatingRef.current.add(id);
    setIsSaving(true);
    try {
      const { row } = await notesMutations.update(env, id, {
        kind,
        text: trimmed,
        custom_label: kind === 'custom' ? (customLabel ?? null) : null,
        custom_color: kind === 'custom' ? (customColor ?? null) : null,
      }, { seen });
      return row ?? queryClient.getQueryData<Note[]>(QUERY_KEYS.notes(env.bookId))?.find((n) => n.id === id);
    } catch (e) {
      setError(toUserMessage(e, NOT_SAVED));
    } finally {
      updatingRef.current.delete(id);
      setIsSaving(false);
    }
  }, [env, queryClient, setError]);

  const onDelete = useCallback((id: string) => {
    if (!env) return;
    notesMutations.remove(env, id).catch((e: unknown) => {
      setError(toUserMessage(e, 'Не удалось удалить заметку. Попробуйте ещё раз.'));
    });
  }, [env, setError]);

  const onReorder = useCallback(async (notes: Note[], event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || !env || active.id === over.id) return;

    const oldIndex = notes.findIndex((n) => n.id === active.id);
    const newIndex = notes.findIndex((n) => n.id === over.id);
    const reordered = arrayMove(notes, oldIndex, newIndex).map((n, i) => ({ ...n, position: i }));
    try {
      await notesMutations.reorder(env, reordered, notes);
    } catch (e) {
      setError(toUserMessage(e));
    }
  }, [env, setError]);

  return { isSaving, onAdd, onUpdate, onDelete, onReorder };
}
