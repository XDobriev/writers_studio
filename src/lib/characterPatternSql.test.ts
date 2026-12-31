import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { buildCharacterMatchers } from './characterMatching';

describe('шаблон поиска в SQL-тесте', () => {
  it('совпадает с тем, что строит клиент, — иначе supabase/tests проверяет не тот шаблон', () => {
    const sql = readFileSync('supabase/tests/character_pattern_sync.sql', 'utf8');
    const body = buildCharacterMatchers([
      { id: 'm', name: 'Мира Ветрова', aliases: ['Д. Ватсон', 'рыжая'] },
    ]).get('m')!.body;

    expect(sql.match(/\$p\$(.*)\$p\$/)?.[1]).toBe(body);
  });

  it('второй шаблон (апостроф и слово-звание) тоже совпадает с клиентским', () => {
    const sql = readFileSync('supabase/tests/character_pattern_sync.sql', 'utf8');
    const body = buildCharacterMatchers([
      { id: 'a', name: 'Шарль д’Артаньян', aliases: ['старик'] },
    ]).get('a')!.body;

    expect(sql.match(/\$a\$(.*)\$a\$/)?.[1]).toBe(body);
  });
});

// Функция в БД отклоняет такие конструкции (20261211120000_character_pattern_quantifiers.sql):
// если клиент начнёт их строить, связи персонажей молча перестанут обновляться.
describe('шаблон клиента проходит фильтр функции в БД', () => {
  it.each([
    ['обычное имя', 'Анна', []],
    ['три слова и прозвища', 'Александра Константиновна Преображенская', ['Саша', 'госпожа Преображенская', 'Белая Дама']],
    ['латиница', 'Dantès', ['Edmond', 'Monte Cristo', 'O’Brien', 'John']],
    ['цифры в имени', 'Агент 007', ['R2-D2', 'Пётр III']],
    ['знаки в прозвище', 'Д. Ватсон', ['«Док» (хирург)', 'a\b', '{x}', '(?=)']],
  ])('%s', (_, name, aliases) => {
    const body = buildCharacterMatchers([{ id: 'x', name, aliases }]).get('x')!.body!;

    expect(body.length).toBeLessThanOrEqual(100_000);
    expect(body).not.toMatch(/\\[^s.]/);
    expect(body).not.toMatch(/\(\?[=!<]/);
    expect(body.replaceAll('{0,4}', '')).not.toMatch(/\{[0-9]/);
    const allowed = ['[\\s«»"()]+', '\\.?', '\\s*', '(?:'];
    expect(allowed.reduce((rest, token) => rest.replaceAll(token, ' '), body)).not.toMatch(/[*+?]/);
  });
});
