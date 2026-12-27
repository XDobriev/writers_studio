// Перетаскивание карточек на доске лендинга. Отдельный файл, чтобы dnd-kit не грузился вместе со страницей.
import { useState } from 'react';
import {
  closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { dndAccessibility, sortableRoleDescription } from '../lib/dndAccessibility';
import { LandingBoardCard, type BoardChapter } from './LandingBoardCard';

const MOUSE = { activationConstraint: { distance: 6 } };
// Палец сначала удерживает карточку: короткий жест по-прежнему прокручивает страницу.
const TOUCH = { activationConstraint: { delay: 180, tolerance: 8 } };
// Подсказки для программ чтения с экрана — вне списка: внутри <ol> могут лежать только <li>.
const ACCESSIBILITY = { ...dndAccessibility, container: document.body };
const KEYBOARD = { coordinateGetter: sortableKeyboardCoordinates };

export interface LiveCardsProps {
  chapters: BoardChapter[];
  onMove: (next: BoardChapter[], movedId: string) => void;
}

export default function LandingBoardLive({ chapters, onMove }: LiveCardsProps) {
  const sensors = useSensors(useSensor(MouseSensor, MOUSE), useSensor(TouchSensor, TOUCH), useSensor(KeyboardSensor, KEYBOARD));
  // Номера меняются уже во время переноса: видно, какой главой станет карточка.
  const [target, setTarget] = useState<{ from: number; to: number } | null>(null);
  const indexOf = (id: unknown) => chapters.findIndex((c) => c.id === id);
  const numbers = target ? arrayMove(chapters, target.from, target.to) : chapters;

  const drop = ({ active, over }: DragEndEvent) => {
    setTarget(null);
    if (!over || active.id === over.id) return;
    onMove(arrayMove(chapters, indexOf(active.id), indexOf(over.id)), String(active.id));
  };

  return (
    <DndContext
      accessibility={ACCESSIBILITY}
      sensors={sensors}
      collisionDetection={closestCenter}
      autoScroll={false}
      onDragOver={({ active, over }) => setTarget(over ? { from: indexOf(active.id), to: indexOf(over.id) } : null)}
      onDragCancel={() => setTarget(null)}
      onDragEnd={drop}
    >
      <SortableContext items={chapters.map((c) => c.id)} strategy={rectSortingStrategy}>
        {chapters.map((c) => <LiveCard key={c.id} chapter={c} number={numbers.findIndex((n) => n.id === c.id) + 1} />)}
      </SortableContext>
    </DndContext>
  );
}

function LiveCard({ chapter, number }: { chapter: BoardChapter; number: number }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: chapter.id, attributes: sortableRoleDescription, data: { label: chapter.title },
  });
  return (
    <li ref={setNodeRef} data-dragging={isDragging || undefined} style={{ transform: CSS.Translate.toString(transform), transition }}>
      <LandingBoardCard chapter={chapter} number={number} handleRef={setActivatorNodeRef} {...attributes} {...listeners} />
    </li>
  );
}
