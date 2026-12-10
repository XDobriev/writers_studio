import { describe, it, expect, vi } from 'vitest';

const upload = vi.hoisted(() => vi.fn().mockResolvedValue({ error: null }));
const fetchSearch = vi.hoisted(() => vi.fn<typeof fetch>(async () => Response.json([])));
vi.mock('./supabase', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  const client = createClient('http://127.0.0.1:54321', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetchSearch },
  });
  return {
    ensureAuthReady: vi.fn(),
    supabase: {
      from: client.from.bind(client),
      auth: { getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: 'editor-1' } } } }) },
      storage: { from: () => ({ upload, getPublicUrl: (path: string) => ({ data: { publicUrl: path } }) }) },
    },
  };
});
vi.mock('./imageOptimize', () => ({
  AVATAR_OPTS: {},
  optimizeImage: vi.fn().mockResolvedValue({ type: 'image/webp' }),
}));

import { initialsFromName, ROLE_LABELS, searchCharactersServer, uploadCharacterAvatar } from './characters';

describe('searchCharactersServer', () => {
  it.each([
    ['  Анна  ', 'ilike.%Анна%'],
    ['%', 'ilike.%\\%%'],
    ['_', 'ilike.%\\_%'],
    ['\\', 'ilike.%\\\\%'],
    ['_%\\', 'ilike.%\\_\\%\\\\%'],
  ])('передаёт буквальный поиск по части имени для %j', async (query, expectedFilter) => {
    await searchCharactersServer('book-1', query, 'all');

    const [request] = fetchSearch.mock.lastCall!;
    const url = new URL(request instanceof Request ? request.url : request);
    expect(url.searchParams.get('name')).toBe(expectedFilter);
  });
});

describe('uploadCharacterAvatar', () => {
  // Storage пускает писать только в свою папку, а персонажа мог создать другой участник книги.
  it('кладёт портрет в папку того, кто загружает', async () => {
    const url = await uploadCharacterAvatar('char-1', new File([], 'a.png'));
    expect(upload).toHaveBeenCalledWith('editor-1/char-1.webp', expect.anything(), expect.anything());
    expect(url).toMatch(/^editor-1\/char-1\.webp\?t=\d+$/);
  });
});

describe('initialsFromName', () => {
  it('два слова → первые буквы каждого', () => {
    expect(initialsFromName('Алексей Морозов')).toBe('АМ');
  });
  it('одно слово → первые два символа', () => {
    expect(initialsFromName('Алексей')).toBe('АЛ');
  });
  it('три слова → первые буквы первых двух', () => {
    expect(initialsFromName('Анна Ивановна Петрова')).toBe('АИ');
  });
  it('пустая строка → ··', () => {
    expect(initialsFromName('')).toBe('··');
  });
  it('лишние пробелы игнорируются', () => {
    expect(initialsFromName('  Иван  Петров  ')).toBe('ИП');
  });
});

describe('ROLE_LABELS', () => {
  it('содержит все три роли', () => {
    expect(Object.keys(ROLE_LABELS)).toHaveLength(3);
  });
  it('каждая роль имеет непустой label', () => {
    for (const label of Object.values(ROLE_LABELS)) {
      expect(label.length).toBeGreaterThan(0);
    }
  });
});
