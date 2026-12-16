import { describe, it, expect } from 'vitest';
import { dndAccessibility, sortableRoleDescription } from './dndAccessibility';

type Args = Parameters<typeof dndAccessibility.announcements.onDragEnd>[0];
const over = (index: number, total: number) =>
  ({ over: { id: 'b4f0a7de-uuid', data: { current: { sortable: { index, items: Array(total).fill('x') } } } } }) as unknown as Args;

describe('dndAccessibility: подсказки перетаскивания', () => {
  it('по-русски, с позицией и без идентификаторов', () => {
    const said = [
      dndAccessibility.announcements.onDragStart!(over(0, 5) as never),
      dndAccessibility.announcements.onDragOver!(over(2, 5) as never),
      dndAccessibility.announcements.onDragEnd(over(2, 5)),
      dndAccessibility.announcements.onDragCancel(over(2, 5)),
    ];
    expect(said[1]).toBe('Позиция 3 из 5.');
    expect(said[2]).toBe('Элемент поставлен на позицию 3 из 5.');
    expect(said.join(' ')).not.toMatch(/[a-z]{3}/i);
    expect(dndAccessibility.screenReaderInstructions.draggable).toContain('пробел');
    expect(sortableRoleDescription.roleDescription).toBe('перемещаемый элемент');
  });

  it('вне списка не называет позицию', () => {
    const outside = { over: null } as unknown as Args;
    expect(dndAccessibility.announcements.onDragEnd(outside)).toBe('Элемент возвращён на место.');
  });
});
