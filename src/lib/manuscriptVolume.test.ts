// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { measureManuscript } from './manuscriptVolume';

const file = (text: string, name: string) => {
  const f = new File([text], name);
  if (!f.arrayBuffer) f.arrayBuffer = async () => new TextEncoder().encode(text).buffer as ArrayBuffer;
  return f;
};

describe('объём рукописи из файла', () => {
  it('делит на главы; названия глав входят в объём', async () => {
    const m = await measureManuscript(file('Глава 1\n\nСнег шёл.\n\nГлава 2\n\nКолокол молчал.', 'Книга.txt'));
    expect(m.chapters.map((c) => c.title)).toEqual(['Глава 1', 'Глава 2']);
    expect(m.chapters[0].chars).toBe('Глава 1'.length + 'Снег шёл.'.length);
    expect(m.chars).toBe('Глава 1Снег шёл.Глава 2Колокол молчал.'.length);
    expect(m.words).toBe(4);
    expect(m.title).toBe('Книга');
    expect(m.needsPro).toBe(false);
  });

  it('в рукописи без глав подставленное студией название объём не увеличивает', async () => {
    const m = await measureManuscript(file('Снег шёл.', 'Книга.txt'));
    expect(m.chapters).toHaveLength(1);
    expect(m.chars).toBe('Снег шёл.'.length);
  });

  it('разметка из файла безопасна для показа', async () => {
    const m = await measureManuscript(file('<img src=x onerror=alert(1)>\n\nТекст', 'a.md'));
    expect(m.chapters[0].html).not.toMatch(/<img[^>]*onerror/i);
  });

  it('старый .doc отклоняется с понятной причиной', async () => {
    await expect(measureManuscript(file('x', 'a.doc'))).rejects.toThrow(/\.doc/);
  });
});

vi.mock('./supabase', () => { throw new Error('счёт рукописи не должен тянуть Supabase'); });
