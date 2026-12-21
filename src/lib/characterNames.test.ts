import { describe, it, expect } from 'vitest';
import { characterLabel, hasAlias, oldNameChapters, oldNameTimelineEvents } from './characterNames';

const c = (id: string, name: string, role: 'protagonist' | 'secondary' | 'minor' = 'minor') => ({ id, name, role });

describe('characterLabel: тёзки различимы в меню', () => {
  it('без тёзок — только имя; пустое имя — «Без имени»', () => {
    expect(characterLabel(c('1', 'Мира'), [c('1', 'Мира'), c('2', 'Лев')])).toBe('Мира');
    expect(characterLabel(c('1', ''), [c('1', '')])).toBe('Без имени');
  });
  it('тёзки с разными ролями — с ролью', () => {
    const all = [c('1', 'Мира', 'protagonist'), c('2', 'мира ', 'minor')];
    expect(characterLabel(all[0], all)).toBe('Мира · главный герой');
    expect(characterLabel(all[1], all)).toBe('мира · эпизодический');
  });
  it('тёзки с одной ролью — с номером по порядку в картотеке', () => {
    const all = [c('1', 'Мира'), c('2', 'Мира')];
    expect(all.map((x) => characterLabel(x, all))).toEqual(['Мира · эпизодический 1', 'Мира · эпизодический 2']);
  });
});

describe('hasAlias: регистр не делает имя новым', () => {
  it('сравнивает без учёта регистра и пробелов по краям', () => {
    expect(hasAlias(['Дядя Ваня'], ' дядя ваня ')).toBe(true);
    expect(hasAlias(['Дядя Ваня'], 'Ваня')).toBe(false);
  });
});

describe('oldNameChapters: где осталось прежнее имя', () => {
  const texts = [
    { id: 'b', title: 'Вторая', position: 1, text: 'Миры не было дома.' },
    { id: 'a', title: 'Первая', position: 0, text: 'Мира проснулась.' },
    { id: 'c', title: 'Третья', position: 2, text: 'Мир велик.' },
  ];
  it('все падежи, главы по порядку книги', () => {
    expect(oldNameChapters(texts, 'Мира', 'Зоя', []).map((t) => t.id)).toEqual(['a', 'b']);
  });
  it('часть прежнего имени из нескольких слов находится отдельно, оставшаяся в новом — нет', () => {
    const t = [
      { id: 'n', title: 'Имя', position: 0, text: 'Анна вошла. Анну ждали.' },
      { id: 's', title: 'Фамилия', position: 1, text: 'Петрова ушла.' },
    ];
    expect(oldNameChapters(t, 'Анна Петрова', 'Ольга Петрова', []).map((c) => c.id)).toEqual(['n']);
    expect(oldNameChapters(t, 'Анна Петрова', 'Анна Орлова', []).map((c) => c.id)).toEqual(['s']);
  });
  it('звание, убранное из имени, переименованием не считается', () => {
    const t = [{ id: 'k', title: 'К', position: 0, text: 'Капитан вышел на мостик.' }];
    expect(oldNameChapters(t, 'Капитан Блад', 'Питер Блад', [])).toEqual([]);
  });
  it('прямой и типографский апострофы — один знак', () => {
    const t = [{ id: 'd', title: 'Д', position: 0, text: 'Д’Артаньян обнажил шпагу.' }];
    expect(oldNameChapters(t, "Д'Артаньян", 'Арамис', []).map((c) => c.id)).toEqual(['d']);
  });
  it('не считает переименованием уточнение имени, смену регистра и имя, оставленное в «других»', () => {
    expect(oldNameChapters(texts, 'Мира', 'Мира Орлова', [])).toEqual([]);
    expect(oldNameChapters(texts, 'Мира', 'мира', [])).toEqual([]);
    expect(oldNameChapters(texts, 'Мира', 'Зоя', ['Мира'])).toEqual([]);
    expect(oldNameChapters(texts, '', 'Зоя', [])).toEqual([]);
  });
});

describe('oldNameTimelineEvents: где осталось прежнее имя в хронологии', () => {
  it('находит прежнее имя в названии или описании и сортирует по позиции', () => {
    const events = [
      { id: 'e2', position: 2, title: 'Поход', description: 'Союз с Мирой' },
      { id: 'e1', position: 0, title: 'Мира уходит', description: null },
      { id: 'e3', position: 1, title: 'Мир', description: 'Тишина' },
    ];
    expect(oldNameTimelineEvents(events, 'Мира', 'Зоя', []).map((e) => e.id)).toEqual(['e1', 'e2']);
  });

  it('не склеивает название и описание через перенос строки в ложное совпадение', () => {
    // «Капитан» — звание, «Ворон» остался в новом имени: отдельно слова не ищутся, только фраза целиком.
    const events = [
      { id: 'split', position: 0, title: 'Приказ Капитан', description: 'Ворон ушёл' },
      { id: 'same-field', position: 1, title: 'Капитан Ворон', description: 'Возвращение' },
    ];
    expect(oldNameTimelineEvents(events, 'Капитан Ворон', 'Майор Ворон', []).map((e) => e.id))
      .toEqual(['same-field']);
  });
});
