import { beforeEach, describe, expect, it, vi } from 'vitest';

const createCharacter = vi.hoisted(() => vi.fn());
vi.mock('./characters', () => ({ createCharacter }));

import { addFoundHeroes } from './addFoundHeroes';

const heroes = [
  { id: 'h1', name: 'Марья Ивановна', aliases: ['Маша'] },
  { id: 'h2', name: 'Савельич', aliases: [] },
  { id: 'h3', name: 'Зурин', aliases: [] },
];
const add = (onAdded = vi.fn()) => addFoundHeroes({ bookId: 'b1', userId: 'u1', position: 2, heroes, onAdded });

beforeEach(() => {
  createCharacter.mockReset();
  createCharacter.mockImplementation((_b: string, _u: string, patch: { id: string }) => Promise.resolve(patch));
});

describe('addFoundHeroes', () => {
  it('создаёт героев по порядку с другими именами и ролью «Второстепенный»', async () => {
    const onAdded = vi.fn();
    await add(onAdded);
    expect(createCharacter.mock.calls).toEqual([
      ['b1', 'u1', { id: 'h1', name: 'Марья Ивановна', aliases: ['Маша'], role: 'secondary', position: 2 }],
      ['b1', 'u1', { id: 'h2', name: 'Савельич', aliases: [], role: 'secondary', position: 3 }],
      ['b1', 'u1', { id: 'h3', name: 'Зурин', aliases: [], role: 'secondary', position: 4 }],
    ]);
    expect(onAdded).toHaveBeenCalledTimes(3);
  });

  it('на сбое останавливается: созданные названы, остальные не тронуты', async () => {
    createCharacter.mockImplementationOnce((_b, _u, patch) => Promise.resolve(patch)).mockRejectedValueOnce(new Error('сбой'));
    const onAdded = vi.fn();
    await expect(add(onAdded)).rejects.toThrow('сбой');
    expect(onAdded.mock.calls.map(([c]) => c.id)).toEqual(['h1']);
    expect(createCharacter).toHaveBeenCalledTimes(2);
  });
});
