// Подсказки перетаскивания для программ чтения с экрана. У dnd-kit они английские и называют
// элементы внутренними идентификаторами.
import type { Announcements, DragOverEvent, ScreenReaderInstructions } from '@dnd-kit/core';

function position(over: DragOverEvent['over']): string | null {
  const sortable = over?.data.current?.sortable as { index: number; items: unknown[] } | undefined;
  return sortable ? `${sortable.index + 1} из ${sortable.items.length}` : null;
}

const announcements: Announcements = {
  onDragStart: () => 'Элемент взят.',
  onDragOver: ({ over }) => {
    const at = position(over);
    return at ? `Позиция ${at}.` : over ? 'Элемент над новым местом.' : 'Элемент вне списка.';
  },
  onDragEnd: ({ over }) => {
    const at = position(over);
    return at ? `Элемент поставлен на позицию ${at}.` : over ? 'Элемент перемещён.' : 'Элемент возвращён на место.';
  },
  onDragCancel: () => 'Перемещение отменено.',
};

const screenReaderInstructions: ScreenReaderInstructions = {
  draggable: 'Чтобы переместить элемент, нажмите пробел или Enter. Двигайте стрелками, пробел или Enter — поставить, Escape — отменить.',
};

export const dndAccessibility = { announcements, screenReaderInstructions };

/** Для `useSortable({ attributes })`: иначе роль читается как английское «sortable». */
export const sortableRoleDescription = { roleDescription: 'перемещаемый элемент' };
