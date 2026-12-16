import { describe, it, expect } from 'vitest';
import { locationChapters, mentionedLocationIds } from './locationMentions';

const places = [
  { id: 'peak', name: 'Северный перевал' },
  { id: 'city', name: 'Ривенделл' },
];

describe('mentionedLocationIds', () => {
  it('находит место в любом падеже', () => {
    expect(mentionedLocationIds('Они вышли к Северному перевалу на рассвете.', places)).toEqual(['peak']);
    expect(mentionedLocationIds('Дорога вела в Ривенделле.', places)).toEqual(['city']);
  });

  it('не режет название на части: одно «северный» не засчитывается', () => {
    expect(mentionedLocationIds('Дул северный ветер, а Северный полюс был далеко.', places)).toEqual([]);
  });

  it('пустой текст и пустое название ничего не находят', () => {
    expect(mentionedLocationIds('', places)).toEqual([]);
    expect(mentionedLocationIds('Ривенделл', [{ id: 'x', name: '  ' }])).toEqual([]);
  });
});

describe('нарицательные названия', () => {
  const found = (name: string, text: string) => mentionedLocationIds(text, [{ id: 'p', name }]).length === 1;

  it.each([
    ['Деревня', 'Деревья шумели. Дерево упало.'],
    ['Замок', 'Замолчал и отвернулся. Замотали бинт.'],
    ['Берег', 'Берегись!'],
    ['Город', 'Горох рассыпался.'],
    ['Озеро', 'Озерцо заросло.'],
    ['Холмы', 'Холмик у дороги.'],
  ])('«%s» не находится в похожих словах', (name, text) => {
    expect(found(name, text)).toBe(false);
  });

  it.each([
    ['Деревня', 'Вернулись в Деревню.'],
    ['Замок', 'Ворота Замка были открыты.'],
    ['Берег', 'Сидели на Берегу.'],
    ['Озеро', 'Купались в Озере.'],
    ['Поморье', 'Приехали из Поморья.'],
    ['Холмы', 'Бродили по Холмам, ночевали в Холмах.'],
    ['Глухово', 'Жили под Глуховым.'],
    ['Белое озеро', 'Стояли на Белом озере.'],
    ['Синие горы', 'Пропали у Синих гор.'],
  ])('«%s» находится в падежах', (name, text) => {
    expect(found(name, text)).toBe(true);
  });
});

describe('locationChapters', () => {
  it('раскладывает места по главам в порядке книги', () => {
    const map = locationChapters([
      { id: 'c2', title: 'Два', position: 1, text: 'Снова Ривенделл.' },
      { id: 'c1', title: 'Один', position: 0, text: 'Ривенделл и Северный перевал.' },
    ], places);
    expect(map.get('city')?.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(map.get('peak')?.map((c) => c.id)).toEqual(['c1']);
  });
});
