// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { useRelationshipHistory } from './useRelationshipHistory';
import { QUERY_KEYS } from './queries';
import { listRelationshipEvents, type RelationshipEvent } from './relationships';

vi.mock('./relationships', () => ({
  listRelationshipEvents: vi.fn(), createRelationshipEvent: vi.fn(), updateRelationshipEvent: vi.fn(), deleteRelationshipEvent: vi.fn(),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('перепроверяет восстановленный свежий кэш истории при открытии страницы', async () => {
  const event = { id: 'saved-event', relationship_id: 'relationship', chapter_id: 'chapter-12', is_secret: true } as RelationshipEvent;
  vi.mocked(listRelationshipEvents).mockResolvedValue([event]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Перезагрузка успела восстановить кэш до записи последнего изменения на диск.
  client.setQueryData(QUERY_KEYS.relationshipEvents('book'), []);
  const container = document.createElement('div');
  const root = createRoot(container);
  function Probe() {
    const query = useRelationshipHistory('book', 'user', true);
    return <span>{query.data?.map((e) => e.id).join(',')}</span>;
  }
  try {
    await act(async () => {
      root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>);
    });
    // Ждать экран, а не кэш: о записи в кэш React Query сообщает компоненту позже, отдельным таймером.
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(container.textContent).toBe('saved-event');
    });
    expect(listRelationshipEvents).toHaveBeenCalledWith('book');
    expect(client.getQueryData(QUERY_KEYS.relationshipEvents('book'))).toEqual([event]);
  } finally {
    act(() => root.unmount());
    client.clear();
  }
});
