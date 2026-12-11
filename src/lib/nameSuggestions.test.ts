import { describe, it, expect, vi } from 'vitest';
import type { MatchSource } from './characterMatching';
import { hasFormsToSuggest, suggestNameForms, suggestNameFormsAsync } from './nameSuggestions';

const ch = (id: string, name: string, aliases: string[] = []): MatchSource => ({ id, name, aliases });
const suggest = (text: string, characters: MatchSource[], similar = false) =>
  suggestNameForms([text], characters[0].id, characters, { similar });
const forms = (text: string, characters: MatchSource[], similar = false) =>
  suggest(text, characters, similar).map((s) => s.form);

describe('формы короткого имени', () => {
  it('предлагает только формы из текста, с числом и примером', () => {
    const result = suggest('Он ждал Ани. Увидел Аню у моста. Позвал Аню домой.', [ch('a', 'Аня')]);

    expect(result.map((s) => [s.form, s.count, s.selected])).toEqual([['Аню', 2, true], ['Ани', 1, true]]);
    expect(result[0].snippet).toContain('Увидел Аню у моста');
  });

  it('«Лев»: беглая гласная находится, «левый» и «лев» со строчной — нет', () => {
    expect(forms('Позвали Льва. Левый берег. Спал лев, не трогай льва.', [ch('l', 'Лев')])).toEqual(['Льва']);
  });

  it('не предлагает добавленное и то, что уже найдено полным именем', () => {
    expect(forms('Звал Аню. Ани нет.', [ch('a', 'Аня', ['Аню'])])).toEqual(['Ани']);
    expect(forms('Миры Ветровой не было.', [ch('m', 'Мира Ветрова')])).toEqual([]);
  });

  it('обращение предлагается, но не отмечено: «Мир» бывает обычным словом', () => {
    expect(suggest('Мир изменился.', [ch('m', 'Мира')])).toMatchObject([{ form: 'Мир', selected: false }]);
  });

  it('короткое прозвище длинного имени тоже даёт формы', () => {
    expect(forms('Сидел с Аней.', [ch('a', 'Анна', ['Аня'])])).toEqual(['Аней']);
  });

  it('общее имя тёзок предлагается неотмеченным, включая именительный', () => {
    const miras = [ch('v', 'Мира Ветрова'), ch('s', 'Мира Соколова')];
    expect(suggest('Мира вошла. Он ждал Миру.', miras).map((s) => [s.form, s.selected])).toEqual([
      ['Мира', false],
      ['Миру', false],
    ]);
  });
});

describe('пример из текста', () => {
  it('обрезанный по точке не получает четырёх точек подряд', () => {
    const [first] = suggest('Он ждал Аню у моста. У неё дрожали руки. Потом все разошлись.', [ch('a', 'Аня')]);

    expect(first.snippet).toBe('Он ждал Аню у моста. У неё дрожали руки…');
  });
});

describe('похожие слова (по кнопке)', () => {
  it('уменьшительное длинного имени предлагается только по запросу и не отмеченным', () => {
    const natasha = [ch('n', 'Наташа')];
    expect(forms('Ах, Наташенька!', natasha)).toEqual([]);
    expect(suggest('Ах, Наташенька!', natasha, true)).toMatchObject([{ form: 'Наташенька', selected: false }]);
  });

  it('для имени из двух слов поиск тоже работает', () => {
    expect(forms('Пришла Ветровочка.', [ch('m', 'Мира Ветрова')], true)).toEqual(['Ветровочка']);
  });
});

describe('hasFormsToSuggest', () => {
  it('нужен коротким именам и тёзкам, а длинным и латинским — нет', () => {
    expect(hasFormsToSuggest('a', [ch('a', 'Аня')])).toBe(true);
    expect(hasFormsToSuggest('a', [ch('a', 'Наташа')])).toBe(false);
    expect(hasFormsToSuggest('a', [ch('a', 'John')])).toBe(false);
    expect(hasFormsToSuggest('v', [ch('v', 'Мария Ветрова'), ch('p', 'Антон Ветров')])).toBe(true);
  });
});

describe('suggestNameFormsAsync', () => {
  it('возвращает результат, идентичный синхронной suggestNameForms', async () => {
    const characters = [ch('a', 'Аня'), ch('b', 'Анна-Мария', ['Ани-Марии'])];
    const texts = [
      'Он ждал Аню у моста. Аня и Анна-Мария молчали.',
      'Позвал Аню домой. Ани-Марии здесь нет. Видел Ани на перроне.',
    ];

    const syncResult = suggestNameForms(texts, 'a', characters, { similar: true });
    const asyncResult = await suggestNameFormsAsync(texts, 'a', characters, { similar: true });

    expect(asyncResult).toEqual(syncResult);
  });

  it('уступает поток управления между порциями работы, не блокируя ввод', async () => {
    const yields = vi.fn().mockResolvedValue(undefined);
    const result = await suggestNameFormsAsync(
      ['Он ждал Аню.', 'Позвал Аню домой.', 'Ани нет.'],
      'a',
      [ch('a', 'Аня')],
      { similar: false },
      { sliceMs: 0, yieldControl: yields },
    );

    expect(result).not.toBeNull();
    expect(yields).toHaveBeenCalled();
  });

  it('прекращает подсчёт досрочно при отмене через AbortSignal', async () => {
    const controller = new AbortController();
    let calls = 0;
    const result = await suggestNameFormsAsync(
      ['Он ждал Аню.', 'Позвал Аню домой.', 'Ани нет.'],
      'a',
      [ch('a', 'Аня')],
      { similar: false },
      {
        sliceMs: 0,
        signal: controller.signal,
        yieldControl: async () => {
          calls++;
          controller.abort();
        },
      },
    );

    expect(result).toBeNull();
    expect(calls).toBe(1);
  });
});
