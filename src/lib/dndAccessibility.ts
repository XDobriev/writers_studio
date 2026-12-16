// Подсказки перетаскивания для программ чтения с экрана. У dnd-kit они английские и называют
// элементы внутренними идентификаторами.
import type { Announcements, DragOverEvent, ScreenReaderInstructions } from '@dnd-kit/core';

function position(over: DragOverEvent['over']): string | null {
  const sortable = over?.data.current?.sortable as { index: number; items: unknown[] } | undefined;
  return sortable ? `${sortable.index + 1} из ${sortable.items.length}` : null;
}

// Название кладётся в `useSortable({ data: { label } })`.
function name(active: DragOverEvent['active']): string | null {
  const label = active.data.current?.label as string | undefined;
  return label ? `«${label}»` : null;
}

const announcements: Announcements = {
  onDragStart: ({ active }) => `${name(active) ?? 'Элемент'} взят.`,
  onDragOver: ({ active, over }) => {
    const at = position(over);
    const who = name(active);
    if (at) return who ? `${who}: позиция ${at}.` : `Позиция ${at}.`;
    return `${who ?? 'Элемент'} ${over ? 'над новым местом' : 'вне списка'}.`;
  },
  onDragEnd: ({ active, over }) => {
    const at = position(over);
    const who = name(active) ?? 'Элемент';
    return at ? `${who} поставлен на позицию ${at}.` : over ? `${who} перемещён.` : `${who} возвращён на место.`;
  },
  onDragCancel: ({ active }) => {
    const who = name(active);
    return who ? `Перемещение ${who} отменено.` : 'Перемещение отменено.';
  },
};

const screenReaderInstructions: ScreenReaderInstructions = {
  draggable: 'Чтобы переместить элемент, нажмите пробел или Enter. Двигайте стрелками, пробел или Enter — поставить, Escape — отменить.',
};

export const dndAccessibility = { announcements, screenReaderInstructions };

/** Для `useSortable({ attributes })`: иначе роль читается как английское «sortable». */
export const sortableRoleDescription = { roleDescription: 'перемещаемый элемент' };
