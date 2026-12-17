// Подсказки перетаскивания называют то, что тащат, а не только позицию (B-55).
import { describe, expect, it } from 'vitest';
import { dndAccessibility } from './dndAccessibility';

const active = { data: { current: { label: 'Шторм' } } } as never;
const over = { data: { current: { sortable: { index: 1, items: ['a', 'b', 'c'] } } } } as never;
const { announcements } = dndAccessibility;

describe('dndAccessibility', () => {
  it('называет взятый элемент на каждом шаге', () => {
    expect(announcements.onDragStart({ active })).toBe('«Шторм» взят.');
    expect(announcements.onDragOver({ active, over })).toBe('«Шторм»: позиция 2 из 3.');
    expect(announcements.onDragEnd({ active, over })).toBe('«Шторм» поставлен на позицию 2 из 3.');
    expect(announcements.onDragCancel({ active, over: null })).toBe('Перемещение «Шторм» отменено.');
  });

  it('без названия говорит «Элемент»', () => {
    const unnamed = { data: { current: undefined } } as never;
    expect(announcements.onDragStart({ active: unnamed })).toBe('Элемент взят.');
    expect(announcements.onDragCancel({ active: unnamed, over: null })).toBe('Перемещение отменено.');
  });
});
