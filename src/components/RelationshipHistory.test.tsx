// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, expect, it, vi } from 'vitest';
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { RelationshipHistory } from './RelationshipHistory';

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

it('сбой удаления записи: окно остаётся открытым и называет причину', async () => {
  type Props = ComponentProps<typeof RelationshipHistory>;
  const onDelete = vi.fn<Props['onDelete']>().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(undefined);
  const props = {
    relationship: { id: 'r1', char_a_id: 'a', char_b_id: 'b', label_a: 'друг', label_b: 'друг', is_secret: false },
    characters: [{ id: 'a', name: 'Алиса' }, { id: 'b', name: 'Борис' }],
    chapters: [{ id: 'c1', title: 'Глава 1', position: 0 }],
    events: [{ id: 'e1', relationship_id: 'r1', chapter_id: 'c1', chapter_title: 'Глава 1', label_a: 'враг', label_b: 'враг', is_secret: false, note: '' }],
    chapterId: 'c1', draft: null, onDraftChange: vi.fn(), onClose: vi.fn(),
    onBaselineSave: vi.fn(), onSave: vi.fn(), onDelete, onNavigateChapter: vi.fn(),
  } as unknown as Props;
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  act(() => root!.render(<RelationshipHistory {...props} />));

  const button = (text: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent === text)!;
  act(() => button('Удалить запись').click());
  await act(async () => button('Удалить').click());
  const dialog = document.body.querySelector('[role=alertdialog]')!;
  expect(dialog.querySelector('[role=alert]')?.textContent).toContain('Нет соединения с сервером');

  await act(async () => button('Удалить').click());
  expect(onDelete.mock.calls).toEqual([['e1'], ['e1']]);
  await vi.waitFor(() => expect(document.body.querySelector('[role=alertdialog]')).toBeNull(), 4000);
});

it('Ctrl+Enter в пояснении сохраняет изменение (B-73)', async () => {
  type Props = ComponentProps<typeof RelationshipHistory>;
  const onSave = vi.fn().mockResolvedValue(undefined);
  const props = {
    relationship: { id: 'r1', char_a_id: 'a', char_b_id: 'b', label_a: 'друг', label_b: 'друг', is_secret: false },
    characters: [{ id: 'a', name: 'Алиса' }, { id: 'b', name: 'Борис' }],
    chapters: [{ id: 'c1', title: 'Глава 1', position: 0 }], events: [], chapterId: 'c1',
    draft: { relationshipId: 'r1', editing: 'new', value: { label_a: 'враг', label_b: 'враг', is_secret: false, chapter_id: 'c1', note: 'Ссора' } },
    onDraftChange: vi.fn(), onClose: vi.fn(), onBaselineSave: vi.fn(), onSave, onDelete: vi.fn(), onNavigateChapter: vi.fn(),
  } as unknown as Props;
  const el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
  act(() => root!.render(<RelationshipHistory {...props} />));
  await act(async () => { el.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })); });
  expect(onSave).toHaveBeenCalledWith('r1', expect.objectContaining({ note: 'Ссора', label_a: 'враг' }), undefined);
});
