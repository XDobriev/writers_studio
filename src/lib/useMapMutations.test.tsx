// @vitest-environment jsdom
// Правка места ждёт в очереди (ушли с карты, пока сервер не отвечал): новая не должна обойти её.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { updateLocation, updateStamp } = vi.hoisted(() => ({ updateLocation: vi.fn(), updateStamp: vi.fn() }));
vi.mock('./supabase', () => ({ supabase: {}, ensureAuthReady: async () => {} }));
vi.mock('./locations', async (original) => ({ ...(await original<object>()), updateLocation }));

vi.mock('./mapStamps', async (original) => ({ ...(await original<object>()), updateStamp }));

import { useMapMutations } from './useMapMutations';
import { useErrorState } from './useErrorState';
import { clearOfflineStore, getOutboxItem, upsertOutboxItem } from './offlineStore';
import { QUERY_KEYS } from './queries';

let api: ReturnType<typeof useMapMutations>;
let root: Root;
const qc = new QueryClient();
const setError = vi.fn();
let shown: string | null;

beforeEach(async () => {
  await clearOfflineStore();
  setError.mockReset();
  updateLocation.mockReset().mockResolvedValue({ id: 'l1', name: 'Маяк', description: 'новое' });
  qc.setQueryData(QUERY_KEYS.locations('b1'), [{ id: 'l1', name: 'Маяк', description: 'старое' }]);
  function Harness() {
    const state = useErrorState();
    shown = state.error;
    api = useMapMutations({ bookId: 'b1', userId: 'u1', locations: [], selectedStampType: 'mountain', setError: (m, source) => { setError(m); state.setError(m, source); }, clearFailure: state.clearFailure });
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness))); });
});
afterEach(() => act(() => root.unmount()));

it('в очереди лежит прежняя правка места: новая ложится поверх неё и видна на карте', async () => {
  await upsertOutboxItem({
    id: 'location:l1', kind: 'location_update', entityId: 'l1', bookId: 'b1',
    patch: { description: 'старое', size: 2 }, seen: { description: '' }, queuedAt: 1,
  });

  await act(async () => { expect(await api.onUpdate('l1', { description: 'новое' }, { description: 'старое' })).toBe(true); });

  expect(updateLocation).not.toHaveBeenCalled();
  expect(await getOutboxItem('location:l1')).toMatchObject({ patch: { description: 'новое', size: 2 }, seen: { description: '' } });
  expect(qc.getQueryData(QUERY_KEYS.locations('b1'))).toMatchObject([{ description: 'новое' }]);
});

it('очередь пуста: место записывается сразу', async () => {
  await act(async () => { expect(await api.onUpdate('l1', { description: 'новое' })).toBe(true); });
  expect(updateLocation).toHaveBeenCalledOnce();
  expect(await getOutboxItem('location:l1')).toBeNull();
});

it('рельеф: отказ сервера просит повтор, а удалённый в другом месте — нет', async () => {
  updateStamp.mockRejectedValueOnce(Object.assign(new Error('timeout'), { code: '57014' }));
  await act(async () => { expect(await api.onUpdateStamp('s1', { size: 2 })).toBe(false); });
  updateStamp.mockRejectedValueOnce(Object.assign(new Error('0 rows'), { code: 'PGRST116' }));
  await act(async () => { expect(await api.onUpdateStamp('s1', { size: 2 })).toBe(true); });
});

it('сбой, потом повтор прошёл: сообщение снимает удачная запись, а не сама попытка', async () => {
  updateLocation.mockRejectedValue(Object.assign(new Error('timeout'), { code: '57014' }));
  await act(async () => { await api.onUpdate('l1', { name: 'Порт' }); });
  await act(async () => { await api.onUpdate('l1', { name: 'Порт' }); });
  expect(setError).toHaveBeenCalledTimes(2);
  expect(shown).not.toBeNull();
  updateLocation.mockResolvedValue({ id: 'l1', name: 'Порт' });
  await act(async () => { await api.onUpdate('l1', { name: 'Порт' }); });
  expect(shown).toBeNull();
});

it('рельеф не записался, а место рядом записалось: сообщение о рельефе остаётся', async () => {
  updateStamp.mockRejectedValueOnce(Object.assign(new Error('timeout'), { code: '57014' }));
  await act(async () => { await api.onUpdateStamp('s1', { size: 2 }); });
  await act(async () => { await api.onUpdate('l1', { name: 'Порт' }); });
  expect(shown).not.toBeNull();
  updateStamp.mockResolvedValue({ id: 's1', size: 2 });
  await act(async () => { await api.onUpdateStamp('s1', { size: 2 }); });
  expect(shown).toBeNull();
});
