import { useCallback, useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ChangeEvent } from 'react';
import type { Location, LocationPatch } from './locations';
import type { ConnectionPatch } from './connections';
import type { StampPatch, StampType } from './mapStamps';
import { mapBackgroundPath, removeMapBackgroundFile, updateBook } from './books';
import { supabase, ensureAuthReady } from './supabase';
import { QUERY_KEYS } from './queries';
import { isBookNotFound, toUserMessage } from './errors';
import { connectionsMutations, locationsMutations, stampsMutations } from './offlineAdapters';
import type { MutationEnv } from './offlineMutations';
import type { SeenText } from './longText';
import { hasOutboxItemSync, upsertOutboxItem } from './offlineStore';
import { optimizeImage, MAP_BG_OPTS } from './imageOptimize';

interface UseMapMutationsOptions {
  bookId: string | undefined;
  userId: string | undefined;
  locations: Location[] | undefined;
  selectedStampType: StampType;
  setError: (msg: string, source: string) => void;
  /**
   * Снять сообщение о сбое, когда запись прошла: правки повторяются сами, автор об этом не узнал бы.
   * Только о том же действии (источник — вид действия и id): чужой сбой удачная запись не прячет.
   */
  clearFailure: (...sources: string[]) => void;
}

// Двойной тап по одной точке холста не должен создавать две наложенные сущности.
// Игнорируем create, если предыдущий был <400мс назад и почти в той же точке.
const DUP_TAP_MS = 400;
const DUP_TAP_DIST = 0.015; // доля холста (0..1)
type TapMark = { t: number; x: number; y: number } | null;
function isDuplicateTap(prev: TapMark, x: number, y: number, now: number): boolean {
  return !!prev && now - prev.t < DUP_TAP_MS && Math.abs(x - prev.x) < DUP_TAP_DIST && Math.abs(y - prev.y) < DUP_TAP_DIST;
}

export function useMapMutations({ bookId, userId, locations, selectedStampType, setError, clearFailure }: UseMapMutationsOptions) {
  const queryClient = useQueryClient();
  // Карта работает только онлайн: общий модуль даёт оптимистичный кэш, откат и merge ответа сервера
  // без «эха», но не очередь. Правка места или связи попадает в outbox, только если раздел закрыли,
  // не дождавшись записи (useDebouncedSave); пока она там, новые правки идут поверх неё, а не мимо.
  const env = useMemo<MutationEnv | null>(() => (bookId ? { queryClient, bookId } : null), [queryClient, bookId]);
  const lastLocTapRef = useRef<TapMark>(null);
  const lastStampTapRef = useRef<TapMark>(null);
  const creatingConnRef = useRef(false);
  const fail = useCallback((e: unknown, source: string) => setError(toUserMessage(e), source), [setError]);

  // ── Location ─────────────────────────────────────────────────────────────

  const onCreate = useCallback(async (x: number, y: number) => {
    if (!env || !userId) return;
    const now = Date.now();
    if (isDuplicateTap(lastLocTapRef.current, x, y, now)) return;
    lastLocTapRef.current = { t: now, x, y };
    try {
      const { row } = await locationsMutations.create(env, { userId, payload: { position: locations?.length ?? 0, x, y } });
      clearFailure('place-create');
      return row;
    } catch (e) { fail(e, 'place-create'); }
  }, [env, userId, locations, fail, clearFailure]);

  const onPatchLocal = useCallback((id: string, patch: LocationPatch) => {
    if (!env) return;
    locationsMutations.patchCache(env, id, patch);
  }, [env]);

  // true — записано. При ошибке набранное не откатывается (очередь в WorldMap повторит запись).
  const onUpdate = useCallback(async (id: string, patch: LocationPatch, seen?: SeenText): Promise<boolean> => {
    if (!env) return false;
    try {
      const key = `location:${id}`;
      if (hasOutboxItemSync(key)) {
        locationsMutations.patchCache(env, id, patch);
        await upsertOutboxItem({ id: key, kind: 'location_update', entityId: id, bookId: env.bookId, patch, seen, queuedAt: Date.now() });
        return true;
      }
      await locationsMutations.update(env, id, patch, { seen });
      clearFailure(`place-edit:${id}`);
      return true;
    } catch (e) {
      fail(e, `place-edit:${id}`);
      return false;
    }
  }, [env, fail, clearFailure]);

  /** Сбой бросает: его показывает окно подтверждения. */
  const onDeleteConfirmed = useCallback(async (id: string) => {
    if (!env) return;
    await locationsMutations.remove(env, id);
    clearFailure(`place-edit:${id}`);
  }, [env, clearFailure]);

  // ── Stamp ─────────────────────────────────────────────────────────────────

  const onCreateStamp = useCallback(async (x: number, y: number) => {
    if (!env || !userId) return;
    const now = Date.now();
    if (isDuplicateTap(lastStampTapRef.current, x, y, now)) return;
    lastStampTapRef.current = { t: now, x, y };
    try {
      await stampsMutations.create(env, { userId, payload: { type: selectedStampType, x, y } });
      clearFailure('stamp-create');
    } catch (e) { fail(e, 'stamp-create'); }
  }, [env, userId, selectedStampType, fail, clearFailure]);

  const onUpdateStamp = useCallback(async (id: string, patch: StampPatch): Promise<boolean> => {
    if (!env) return false;
    try {
      await stampsMutations.update(env, id, patch);
      clearFailure(`stamp-edit:${id}`);
      return true;
    } catch (e) {
      fail(e, `stamp-edit:${id}`);
      return isBookNotFound(e); // рельеф уже удалили: повторять нечего
    }
  }, [env, fail, clearFailure]);

  const onDeleteStamp = useCallback(async (id: string) => {
    if (!env) return;
    try {
      await stampsMutations.remove(env, id);
      clearFailure(`stamp-remove:${id}`, `stamp-edit:${id}`);
    } catch (e) {
      fail(e, `stamp-remove:${id}`);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.stamps(env.bookId) });
    }
  }, [env, queryClient, fail, clearFailure]);

  // ── Connection ────────────────────────────────────────────────────────────

  const onCreateConnection = useCallback(async (fromId: string, toId: string) => {
    if (!env || !userId || creatingConnRef.current) return;
    creatingConnRef.current = true;
    try {
      const { row } = await connectionsMutations.create(env, { userId, payload: { fromId, toId } });
      clearFailure('connection-create');
      return row;
    } catch (e) {
      fail(e, 'connection-create');
    } finally {
      creatingConnRef.current = false;
    }
  }, [env, userId, fail, clearFailure]);

  const onUpdateConnection = useCallback(async (id: string, patch: ConnectionPatch): Promise<boolean> => {
    if (!env) return false;
    try {
      const key = `connection:${id}`;
      if (hasOutboxItemSync(key)) {
        connectionsMutations.patchCache(env, id, patch);
        await upsertOutboxItem({ id: key, kind: 'connection_update', entityId: id, bookId: env.bookId, patch, queuedAt: Date.now() });
        return true;
      }
      await connectionsMutations.update(env, id, patch);
      clearFailure(`connection-edit:${id}`);
      return true;
    } catch (e) {
      fail(e, `connection-edit:${id}`);
      return false;
    }
  }, [env, fail, clearFailure]);

  /** Сбой бросает: его показывает окно подтверждения. */
  const onDeleteConnection = useCallback(async (id: string) => {
    if (!env) return;
    try {
      await connectionsMutations.remove(env, id);
      clearFailure(`connection-edit:${id}`);
    } catch (e) {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.connections(env.bookId) });
      throw e;
    }
  }, [env, queryClient, clearFailure]);

  // ── Background / template ─────────────────────────────────────────────────

  const onFileChange = useCallback(async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !bookId || !userId) return;
    e.target.value = '';
    try {
      await ensureAuthReady();
      const optimized = await optimizeImage(file, MAP_BG_OPTS);
      const path = mapBackgroundPath(userId, bookId);
      const { error: uploadError } = await supabase.storage
        .from('map-backgrounds')
        .upload(path, optimized, { upsert: true, contentType: optimized.type });
      if (uploadError) throw uploadError;
      const { data: { publicUrl } } = supabase.storage.from('map-backgrounds').getPublicUrl(path);
      await updateBook(bookId, { map_bg_url: `${publicUrl}?t=${Date.now()}` });
      clearFailure('background');
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.book(bookId) });
    } catch (e) { fail(e, 'background'); }
  }, [bookId, userId, queryClient, fail, clearFailure]);

  const onTemplateChange = useCallback(async (templateId: string) => {
    if (!bookId) return;
    try {
      await updateBook(bookId, { map_template: templateId });
      clearFailure('background');
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.book(bookId) });
    } catch (e) { fail(e, 'background'); }
  }, [bookId, queryClient, fail, clearFailure]);

  const onRemoveBg = useCallback(async () => {
    if (!bookId) return;
    try {
      await updateBook(bookId, { map_bg_url: null });
      clearFailure('background');
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.book(bookId) });
      if (userId) removeMapBackgroundFile(userId, bookId);
    } catch (e) { fail(e, 'background'); }
  }, [bookId, userId, queryClient, fail, clearFailure]);

  return {
    onCreate, onUpdate, onPatchLocal, onDeleteConfirmed,
    onCreateStamp, onUpdateStamp, onDeleteStamp,
    onCreateConnection, onUpdateConnection, onDeleteConnection,
    onFileChange, onTemplateChange, onRemoveBg,
  };
}
