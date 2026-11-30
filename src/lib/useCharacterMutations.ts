import { useCallback, useRef } from 'react';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import {
  createCharacter,
  deleteCharacter,
  updateCharacter,
  type Character,
  type CharacterPatch,
} from './characters';
import { isPlanLimitError } from './profiles';
import { syncCharacterAcrossAllChapters } from './crossrefs';
import { mergeConfirmed } from './cacheMerge';

// ─── InfiniteData helpers ────────────────────────────────────────────────────
// Чистые функции: единственное место, знающее о структуре InfiniteData<Character[]>.

export function charInfiniteUpdate(
  prev: InfiniteData<Character[]> | undefined,
  id: string,
  patch: Partial<Character>,
): InfiniteData<Character[]> | undefined {
  if (!prev) return prev;
  return { ...prev, pages: prev.pages.map((page) => page.map((c) => (c.id === id ? { ...c, ...patch } as Character : c))) };
}

// Подтверждение сервера без «эха»: поля, допечатанные за время запроса, не откатываются.
function charInfiniteConfirm(
  prev: InfiniteData<Character[]> | undefined,
  updated: Character,
  sent: CharacterPatch,
): InfiniteData<Character[]> | undefined {
  if (!prev) return prev;
  return { ...prev, pages: prev.pages.map((page) => page.map((c) => (c.id === updated.id ? mergeConfirmed(c, updated, sent as Partial<Character>) : c))) };
}

function charInfiniteAppend(
  prev: InfiniteData<Character[]> | undefined,
  created: Character,
): InfiniteData<Character[]> {
  if (!prev) return { pages: [[created]], pageParams: [0] };
  const pages = [...prev.pages];
  pages[pages.length - 1] = [...pages[pages.length - 1], created];
  return { ...prev, pages };
}

function charInfiniteRemove(
  prev: InfiniteData<Character[]> | undefined,
  id: string,
): InfiniteData<Character[]> | undefined {
  if (!prev) return prev;
  return { ...prev, pages: prev.pages.map((page) => page.filter((c) => c.id !== id)) };
}
import {
  createRelationship,
  deleteRelationship,
  updateRelationshipLabels,
  type CharacterRelationship,
} from './relationships';
import { QUERY_KEYS } from './queries';
import { relationshipEventsKey } from './useRelationshipHistory';

interface UseCharacterMutationsOptions {
  bookId: string | undefined;
  userId: string | undefined;
  characters: Character[] | undefined;
  active: Character | null;
  hasNextPage?: boolean;
  cancelSave: (id?: string) => void;
  onError: (msg: string) => void;
  onCreated: (id: string) => void;
  onDeleted: (remaining: Character[], deletedId: string) => void;
  /** Серверный лимит Free (plan_limit) при создании — вызывающий показывает пейволл. */
  onPlanLimit?: () => void;
}

export function useCharacterMutations({
  bookId,
  userId,
  characters,
  active,
  hasNextPage,
  cancelSave,
  onError,
  onCreated,
  onDeleted,
  onPlanLimit,
}: UseCharacterMutationsOptions) {
  const queryClient = useQueryClient();
  const creatingRef = useRef(false);

  // Всё, что выведено из списка персонажей и живёт под другими ключами:
  // поиск, бэклинки, POV-бейджи «Структуры», состав главы в правой панели.
  const invalidateCharacterDerived = useCallback((b: string) => {
    void queryClient.invalidateQueries({ queryKey: ['character-search', b] });
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.matchableCharacters(b) });
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterPovMap(b) });
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterMembersAll() });
  }, [queryClient]);
  const creatingRelRef = useRef(false);
  const onCreate = useCallback(async () => {
    if (!bookId || !userId || creatingRef.current) return;
    creatingRef.current = true;
    const position = characters?.length ?? 0;
    try {
      const created = await createCharacter(bookId, userId, {
        name: '',
        role: 'protagonist',
        position,
      });
      if (hasNextPage) {
        // Аппенд в последнюю ЗАГРУЖЕННУЮ страницу сломал бы getNextPageParam
        // (offset = сумма длин страниц в кэше) — при недогруженных страницах
        // следующий fetchNextPage пропустит один реальный персонаж.
        void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.characters(bookId) });
      } else {
        queryClient.setQueryData<InfiniteData<Character[]>>(QUERY_KEYS.characters(bookId), (prev) =>
          charInfiniteAppend(prev, created),
        );
      }
      // Шаг онбординга «добавить персонажа» считается из БД — сбрасываем закэшированный факт.
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.hasAnyCharacter(userId) });
      invalidateCharacterDerived(bookId);
      onCreated(created.id);
    } catch (e) {
      if (isPlanLimitError(e) && onPlanLimit) {
        onPlanLimit();
        return;
      }
      onError(e instanceof Error ? e.message : 'Неизвестная ошибка');
    } finally {
      creatingRef.current = false;
    }
  }, [bookId, userId, characters, hasNextPage, queryClient, onCreated, onError, onPlanLimit, invalidateCharacterDerived]);

  const onDeleteConfirmed = useCallback(async (characterId: string) => {
    if (!characters || !bookId) return;
    cancelSave(characterId);
    try {
      await deleteCharacter(characterId);
      const remaining = characters.filter((c) => c.id !== characterId);
      if (hasNextPage) {
        // Не укорачиваем страницу до 49: это сделало бы ещё не загруженных персонажей недоступными.
        void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.characters(bookId) });
      } else {
        queryClient.setQueryData<InfiniteData<Character[]>>(QUERY_KEYS.characters(bookId), (prev) => charInfiniteRemove(prev, characterId));
      }
      queryClient.setQueryData<CharacterRelationship[]>(QUERY_KEYS.relationships(bookId), (prev) =>
        prev ? prev.filter((r) => r.char_a_id !== characterId && r.char_b_id !== characterId) : prev
      );
      void queryClient.invalidateQueries({ queryKey: relationshipEventsKey(bookId) });
      invalidateCharacterDerived(bookId);
      onDeleted(remaining, characterId);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Неизвестная ошибка');
    }
  }, [characters, bookId, queryClient, cancelSave, onDeleted, onError, invalidateCharacterDerived, hasNextPage]);

  const onCreateRelationship = useCallback(async (toId: string, labelMine: string, labelTheirs: string, isSecret = false, sourceId = active?.id) => {
    if (!bookId || !userId || !sourceId || creatingRelRef.current) return false;
    creatingRelRef.current = true;
    try {
      const created = await createRelationship(bookId, userId, sourceId, toId, labelMine, labelTheirs, isSecret);
      queryClient.setQueryData<CharacterRelationship[]>(QUERY_KEYS.relationships(bookId), (prev) => [...(prev ?? []), created]);
      return true;
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Неизвестная ошибка');
      return false;
    } finally {
      creatingRelRef.current = false;
    }
  }, [bookId, userId, active, queryClient, onError]);

  const onDeleteRelationship = useCallback(async (id: string) => {
    if (!bookId) return false;
    try {
      await deleteRelationship(id);
      queryClient.setQueryData<CharacterRelationship[]>(QUERY_KEYS.relationships(bookId), (prev) =>
        prev ? prev.filter((r) => r.id !== id) : prev
      );
      void queryClient.invalidateQueries({ queryKey: relationshipEventsKey(bookId) });
      return true;
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Неизвестная ошибка');
      return false;
    }
  }, [bookId, queryClient, onError]);

  const onRelationshipLabelChange = useCallback(async (id: string, patch: Pick<CharacterRelationship, 'label_a' | 'label_b' | 'is_secret'>) => {
    if (!bookId) return false;
    const rels = queryClient.getQueryData<CharacterRelationship[]>(QUERY_KEYS.relationships(bookId));
    const rel = rels?.find((r) => r.id === id);
    if (!rel) return false;
    try {
      const updated = await updateRelationshipLabels(id, patch);
      queryClient.setQueryData<CharacterRelationship[]>(QUERY_KEYS.relationships(bookId), (prev) =>
        prev ? prev.map((r) => (r.id === id ? updated : r)) : prev
      );
      return true;
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Неизвестная ошибка');
      return false;
    }
  }, [bookId, queryClient, onError]);

  // Ошибка не откатывает набранное: кэш остаётся оптимистичным, а вызывающий
  // useDebouncedSave вернёт патч в очередь и повторит запись.
  const onUpdate = useCallback(async (id: string, patch: CharacterPatch): Promise<Character | undefined> => {
    if (!bookId) return;
    const updated = await updateCharacter(id, patch);
    queryClient.setQueryData<InfiniteData<Character[]>>(
      QUERY_KEYS.characters(bookId),
      (prev) => charInfiniteConfirm(prev, updated, patch),
    );
    if (patch.name !== undefined || patch.aliases !== undefined || patch.role !== undefined) {
      invalidateCharacterDerived(bookId);
    }
    if (patch.name !== undefined || patch.aliases !== undefined) {
      void syncCharacterAcrossAllChapters(updated, bookId)
        .then(() => Promise.all([
          queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterCharactersAll() }),
          queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterMembersAll() }),
        ]))
        .catch((e: unknown) => onError(e instanceof Error ? `Упоминания в главах не обновились: ${e.message}` : 'Упоминания в главах не обновились'));
    }
    return updated;
  }, [bookId, queryClient, invalidateCharacterDerived, onError]);

  return { onCreate, onUpdate, onDeleteConfirmed, onCreateRelationship, onDeleteRelationship, onRelationshipLabelChange };
}
