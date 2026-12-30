import { useCallback, useContext, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { arrayMove } from '@dnd-kit/sortable';
import type { DragEndEvent } from '@dnd-kit/core';
import type { Note, NoteKind } from './notes';
import { DemoCastContext } from './demoCast';
import { QUERY_KEYS } from './queries';
import { toUserMessage } from './errors';
import { newClientUuid } from './offlineStore';
import { notesMutations } from './offlineAdapters';
import { useMutationEnv } from './useMutationEnv';
import type { SeenText } from './longText';

interface UseNoteMutationsOptions {
  bookId: string | undefined;
  userId?: string;
  setError: (msg: string, source: string) => void;
  /** Новая попытка снимает прошлый сбой заметок: рядом с сохранённой заметкой «не сохранилась» читалось бы как потеря. */
  clearFailure: (source: string) => void;
}

const SOURCE = 'note';
const NOT_SAVED = 'Заметка не сохранилась. Попробуйте ещё раз.';

/** Мутации заметок: правило «сеть или outbox» — в offlineMutations, здесь только намерения. */
export function useNoteMutations({ bookId, userId, setError, clearFailure }: UseNoteMutationsOptions) {
  const queryClient = useQueryClient();
  // Демо: заметка остаётся на странице, в базу и в очередь не уходит.
  const demo = useContext(DemoCastContext)?.noteActions;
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
    if (demo) return trimmed ? demo.add({ kind, text: trimmed, label: customLabel, chapterId }) : undefined;
    if (addingRef.current || !env || !trimmed) return;
    addingRef.current = true;
    clearFailure(SOURCE);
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
      setError(toUserMessage(e, NOT_SAVED), SOURCE);
    } finally {
      addingRef.current = false;
      setIsSaving(false);
    }
  }, [demo, env, userId, setError, clearFailure]);

  const onUpdate = useCallback(async (
    id: string,
    kind: NoteKind,
    text: string,
    customLabel?: string,
    customColor?: string,
    seen?: SeenText,
  ): Promise<Note | undefined> => {
    const trimmed = text.trim();
    if (demo) return trimmed ? demo.update(id, { kind, text: trimmed, label: customLabel }) : undefined;
    if (updatingRef.current.has(id) || !env || !trimmed) return;
    updatingRef.current.add(id);
    clearFailure(SOURCE);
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
      setError(toUserMessage(e, NOT_SAVED), SOURCE);
    } finally {
      updatingRef.current.delete(id);
      setIsSaving(false);
    }
  }, [demo, env, queryClient, setError, clearFailure]);

  const onDelete = useCallback((id: string) => {
    if (demo) { demo.remove(id); return; }
    if (!env) return;
    clearFailure(SOURCE);
    notesMutations.remove(env, id).catch((e: unknown) => {
      setError(toUserMessage(e, 'Не удалось удалить заметку. Попробуйте ещё раз.'), SOURCE);
    });
  }, [demo, env, setError, clearFailure]);

  const onReorder = useCallback(async (notes: Note[], event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || !env || active.id === over.id) return;

    clearFailure(SOURCE);
    const oldIndex = notes.findIndex((n) => n.id === active.id);
    const newIndex = notes.findIndex((n) => n.id === over.id);
    const reordered = arrayMove(notes, oldIndex, newIndex).map((n, i) => ({ ...n, position: i }));
    try {
      await notesMutations.reorder(env, reordered, notes);
    } catch (e) {
      setError(toUserMessage(e), SOURCE);
    }
  }, [env, setError, clearFailure]);

  return { isSaving, onAdd, onUpdate, onDelete, onReorder };
}
