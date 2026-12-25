import { vi, describe, it, expect, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({
  characters: [] as { id: string; user_id: string; name: string; aliases: string[] }[],
  upserted: [] as { character_id: string }[],
  rpc: vi.fn().mockResolvedValue({ error: null }),
}));

vi.mock('./supabase', () => {
  const chain = {
    update: () => chain,
    delete: () => chain,
    eq: () => chain,
    in: () => chain,
    then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
  };
  return {
    supabase: {
      rpc: db.rpc,
      from: (table: string) => table === 'characters'
        ? { select: () => ({ eq: () => Promise.resolve({ data: db.characters, error: null }) }) }
        : {
          ...chain,
          upsert: (rows: { character_id: string }[]) => {
            db.upserted.push(...rows);
            return Promise.resolve({ error: null });
          },
        },
    },
  };
});

import { syncBacklinks, syncCharacterAcrossAllChapters, syncNewCharacters } from './crossrefs';

const row = (id: string, name: string, aliases: string[] = []) => ({ id, user_id: 'u', name, aliases });

beforeEach(() => {
  db.characters = [];
  db.upserted = [];
  db.rpc.mockClear();
});

const linked = async (html: string) => {
  db.upserted = [];
  await syncBacklinks('ch', 'book', html, db.characters);
  return db.upserted.map((r) => r.character_id);
};

describe('syncBacklinks', () => {
  it('срезает HTML перед поиском и находит по части имени', async () => {
    db.characters = [row('mira', 'Мира Ветрова')];
    expect(await linked('<p><strong>Мира</strong> пришла домой.</p>')).toEqual(['mira']);
    expect(await linked('<p>Конец <em>мира</em>.</p>')).toEqual([]);
  });

  it('B-42: тег внутри слова не разрывает его, а граница блока — разрывает; так же режет теги база', async () => {
    db.characters = [row('anna', 'Анна')];
    expect(await linked('<p>Ан<em>на</em> пришла.</p>')).toEqual(['anna']);
    expect(await linked('<p><span class="spell">Ан</span>на пришла.</p>')).toEqual(['anna']);
    expect(await linked('<p>Ан</p><p>на пришла.</p>')).toEqual([]);
    expect(await linked('<p>Ан<br>на пришла.</p>')).toEqual([]);
    expect(await linked('<ul><li>Ан</li><li>на</li></ul>')).toEqual([]);
  });

  it('не связывает тёзок по одному имени', async () => {
    db.characters = [row('vet', 'Мира Ветрова'), row('sok', 'Мира Соколова')];
    expect(await linked('<p>Мира вошла.</p>')).toEqual([]);
    expect(await linked('<p>Соколова вошла.</p>')).toEqual(['sok']);
  });

  it('латиница: не цепляет часть слова', async () => {
    db.characters = [row('j', 'John')];
    expect(await linked('<p>Привет, John!</p>')).toEqual(['j']);
    expect(await linked('<p>Johnson came</p>')).toEqual([]);
  });

  it('пустое имя и пустые прозвища не находятся', async () => {
    db.characters = [row('e', '', ['', '   '])];
    expect(await linked('<p>Алиса</p>')).toEqual([]);
  });
});

describe('syncCharacterAcrossAllChapters', () => {
  const calls = () => db.rpc.mock.calls.map(([fn, args]) => [fn, args.p_character_id, args.p_pattern]);

  it('отправляет в БД шаблон с частями имени', async () => {
    db.characters = [row('mira', 'Мира Ветрова')];
    await syncCharacterAcrossAllChapters('book', 'mira', { name: '', aliases: [] });

    expect(calls()).toHaveLength(1);
    const [fn, id, pattern] = calls()[0];
    expect([fn, id]).toEqual(['sync_character_chapters_by_pattern', 'mira']);
    expect(new RegExp(pattern as string, 'u').test('Ветровой')).toBe(true);
  });

  it('сам правленый персонаж пересчитывается, даже если шаблон не изменился', async () => {
    db.characters = [row('anna', 'Анна'), row('mira', 'Мира')];
    await syncCharacterAcrossAllChapters('book', 'anna', { name: 'Анна', aliases: [] });

    expect(calls().map(([, id]) => id)).toEqual(['anna']);
  });

  it('новый тёзка пересчитывает и прежнего', async () => {
    db.characters = [row('vet', 'Мира Ветрова'), row('sok', 'Мира Соколова'), row('anna', 'Анна')];
    await syncCharacterAcrossAllChapters('book', 'sok', { name: '', aliases: [] });

    expect(calls().map(([, id]) => id).sort()).toEqual(['sok', 'vet']);
  });

  it('переименование тёзки возвращает имя оставшемуся', async () => {
    db.characters = [row('vet', 'Мира Ветрова'), row('sok', 'Дарья Соколова')];
    await syncCharacterAcrossAllChapters('book', 'sok', { name: 'Мира Соколова', aliases: [] });

    expect(calls().map(([, id]) => id).sort()).toEqual(['sok', 'vet']);
  });

  it('удаление тёзки пересчитывает только оставшегося', async () => {
    db.characters = [row('vet', 'Мира Ветрова')];
    await syncCharacterAcrossAllChapters('book', 'sok', { name: 'Мира Соколова', aliases: [] });

    expect(calls().map(([, id]) => id)).toEqual(['vet']);
  });

  it('имя стёрто — уходит пустой шаблон, чтобы снять связи', async () => {
    db.characters = [row('a', '')];
    await syncCharacterAcrossAllChapters('book', 'a', { name: 'Анна', aliases: [] });

    expect(calls()).toEqual([['sync_character_chapters_by_pattern', 'a', '']]);
  });
});

describe('syncNewCharacters', () => {
  it('пересчитывает новых и прежнего тёзку, остальных не трогает', async () => {
    db.characters = [row('vet', 'Мира Ветрова'), row('anna', 'Анна'), row('sok', 'Мира Соколова'), row('lev', 'Лев')];
    await syncNewCharacters('book', ['sok', 'lev']);

    expect(db.rpc.mock.calls.map(([, args]) => args.p_character_id).sort()).toEqual(['lev', 'sok', 'vet']);
  });
});
