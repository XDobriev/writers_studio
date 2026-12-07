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
});
