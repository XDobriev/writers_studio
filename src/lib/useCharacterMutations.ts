import { useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Character, CharacterPatch } from './characters';
import { isPlanLimitError } from './profiles';
import { syncCharacterAcrossAllChapters } from './crossrefs';
import type { CharacterRelationship } from './relationships';
import { QUERY_KEYS } from './queries';
import { invalidateCharacterDerived, patchCharacterInDerivedCaches } from './chapterMutations';
import { newClientUuid } from './offlineStore';
import { charactersAdapter, charactersMutations } from './offlineAdapters';
import { seenBefore, type SeenText } from './longText';
import { useMutationEnv } from './useMutationEnv';
import { toUserMessage } from './errors';

interface UseCharacterMutationsOptions {
  bookId: string | undefined;
  userId: string | undefined;
  characters: Character[] | undefined;
  hasNextPage?: boolean;
  cancelSave: (id?: string) => (() => void) | undefined;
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
  hasNextPage,
  cancelSave,
  onError,
  onCreated,
  onDeleted,
  onPlanLimit,
}: UseCharacterMutationsOptions) {
  const queryClient = useQueryClient();
  const creatingRef = useRef(false);
  const env = useMutationEnv(bookId);

  const invalidateDerived = useCallback(
    (b: string) => invalidateCharacterDerived(queryClient, b),
    [queryClient],
  );

  // Имя и прозвища до правки: кэш обновляется на каждый ввод, а пересчёту тёзок нужно прежнее.
  const previousNamesRef = useRef(new Map<string, Pick<Character, 'name' | 'aliases'>>());
  const namesOf = useCallback((id: string): Pick<Character, 'name' | 'aliases'> => {
    const found = characters?.find((c) => c.id === id);
    return previousNamesRef.current.get(id) ?? { name: found?.name ?? '', aliases: found?.aliases ?? [] };
  }, [characters]);

  const resyncMentions = useCallback((b: string, id: string, previous: Pick<Character, 'name' | 'aliases'>) => {
    void syncCharacterAcrossAllChapters(b, id, previous)
      .then(() => Promise.all([
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterCharactersAll() }),
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterMembersAll() }),
      ]))
      .catch((e: unknown) => onError(`Упоминания в главах не обновились. ${toUserMessage(e)}`));
  }, [queryClient, onError]);

  const onCreate = useCallback(async () => {
    if (!env || !userId || creatingRef.current) return;
    creatingRef.current = true;
    const position = characters?.length ?? 0;
    try {
      // При hasNextPage кэш страниц не трогаем: аппенд в последнюю загруженную страницу сломал бы
      // getNextPageParam (offset = сумма длин страниц), поэтому офлайн показывает оверлей outbox,
      // а онлайн — перечитывание.
      const { row, offline } = await charactersMutations.create(env, {
        userId,
        paginated: hasNextPage,
        payload: {
          id: newClientUuid(),
          name: '',
          role: 'protagonist',
          position,
          age: null,
          quote: '',
          appearance: '',
          personality: '',
          interior_life: '',
          exterior_life: '',
          gap: '',
          backstory: '',
          notes: '',
          avatar_url: null,
          aliases: [],
        },
      });
      if (!offline) {
        // Шаг онбординга «добавить персонажа» считается из БД — сбрасываем закэшированный факт.
        void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.hasAnyCharacter(userId) });
        invalidateDerived(env.bookId);
      }
      onCreated(row.id);
    } catch (e) {
      if (isPlanLimitError(e) && onPlanLimit) {
        onPlanLimit();
        return;
      }
      onError(toUserMessage(e));
    } finally {
      creatingRef.current = false;
    }
  }, [env, userId, characters, hasNextPage, queryClient, onCreated, onError, onPlanLimit, invalidateDerived]);

  /** Сбой бросает: его показывает окно подтверждения. */
  const onDeleteConfirmed = useCallback(async (characterId: string) => {
    if (!characters || !env) return;
    const restoreEdit = cancelSave(characterId);
    // Страницу не укорачиваем до 49 при hasNextPage: ещё не загруженные персонажи стали бы недоступны.
    const { offline } = await charactersMutations.remove(env, characterId, { paginated: hasNextPage })
      // Герой остался, а с ним и правка, которую ещё не успели записать.
      .catch((e: unknown) => { restoreEdit?.(); throw e; });
    const remaining = characters.filter((c) => c.id !== characterId);
    queryClient.setQueryData<CharacterRelationship[]>(QUERY_KEYS.relationships(env.bookId), (prev) =>
      prev ? prev.filter((r) => r.char_a_id !== characterId && r.char_b_id !== characterId) : prev,
    );
    if (!offline) {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.relationshipEvents(env.bookId) });
      invalidateDerived(env.bookId);
      const previous = namesOf(characterId);
      // Пустой черновик ни с кем не делил имя — пересчитывать нечего.
      if (previous.name || previous.aliases.length > 0) resyncMentions(env.bookId, characterId, previous);
    }
    previousNamesRef.current.delete(characterId);
    onDeleted(remaining, characterId);
  }, [characters, env, queryClient, cancelSave, onDeleted, invalidateDerived, hasNextPage, namesOf, resyncMentions]);

  /**
   * Оптимистичный патч кэша на каждый ввод; запись уйдёт позже через `onUpdate` (debounce).
   * Возвращает, что длинные поля показывали до этого ввода.
   */
  const patchLocal = useCallback((id: string, patch: CharacterPatch): SeenText | undefined => {
    if (!env) return undefined;
    const key = charactersAdapter.key(env.bookId);
    // Уже начатый запрос списка может вернуть удалённый псевдоним.
    if (patch.aliases !== undefined) void env.queryClient.cancelQueries({ queryKey: key, exact: true });
    if (patch.name !== undefined || patch.aliases !== undefined) previousNamesRef.current.set(id, namesOf(id));
    const before = charactersAdapter.cache.find(env.queryClient, key, id);
    charactersMutations.patchCache(env, id, patch);
    patchCharacterInDerivedCaches(env.queryClient, env.bookId, id, patch);
    return before && seenBefore('characters', before, patch);
  }, [env, namesOf]);

  // Настоящая ошибка не откатывает набранное: кэш остаётся оптимистичным, а вызывающий
  // useDebouncedSave вернёт патч в очередь и повторит запись. Сбой сети — в outbox.
  const onUpdate = useCallback(async (id: string, patch: CharacterPatch, seen?: SeenText): Promise<{ character?: Character; offline: boolean }> => {
    if (!env) return { offline: false };
    const previous = namesOf(id);
    const { row, offline } = await charactersMutations.update(env, id, patch, { optimistic: false, seen });
    if (offline || !row) return { offline: true };
    if (patch.name !== undefined || patch.aliases !== undefined || patch.role !== undefined) {
      patchCharacterInDerivedCaches(env.queryClient, env.bookId, id, {
        name: row.name,
        aliases: row.aliases,
        role: row.role,
      });
      invalidateDerived(env.bookId);
    }
    if (patch.name !== undefined || patch.aliases !== undefined) {
      // Сохранённое становится «прежним»: пока шёл запрос, в поле могли набрать дальше.
      previousNamesRef.current.set(id, { name: row.name, aliases: row.aliases ?? [] });
      resyncMentions(env.bookId, id, previous);
    }
    return { character: row, offline: false };
  }, [env, invalidateDerived, namesOf, resyncMentions]);

  return { onCreate, onUpdate, onDeleteConfirmed, patchLocal };
}
