import { describe, it, expect, vi } from 'vitest';

const upload = vi.hoisted(() => vi.fn().mockResolvedValue({ error: null }));
vi.mock('./supabase', () => ({
  ensureAuthReady: vi.fn(),
  supabase: {
    from: vi.fn(),
    auth: { getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: 'editor-1' } } } }) },
    storage: { from: () => ({ upload, getPublicUrl: (path: string) => ({ data: { publicUrl: path } }) }) },
  },
}));
vi.mock('./imageOptimize', () => ({
  AVATAR_OPTS: {},
  optimizeImage: vi.fn().mockResolvedValue({ type: 'image/webp' }),
}));

import { initialsFromName, ROLE_LABELS, uploadCharacterAvatar } from './characters';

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
