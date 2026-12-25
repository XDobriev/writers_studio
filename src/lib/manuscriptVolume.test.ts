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

  it('файл без текста отклоняется, а не роняет страницу', async () => {
    const empty = '<FictionBook><body><section><p> </p></section></body></FictionBook>';
    await expect(measureManuscript(file(empty, 'a.fb2'))).rejects.toThrow('не найден текст');
  });

  it('переносы строк и отступы внутри абзаца знаками не считаются', async () => {
    const fb2 = '<FictionBook><body><section><p>Снег\n        шёл\n   <emphasis>всю</emphasis>\n ночь.</p></section></body></FictionBook>';
    const m = await measureManuscript(file(fb2, 'a.fb2'));
    expect(m.chars).toBe('Снег шёл всю ночь.'.length);
    expect(m.chapters[0].html).toContain('Снег шёл <em>всю</em> ночь.');
  });

  it('слишком большой файл отклоняется до чтения', async () => {
    const big = file('x', 'a.txt');
    Object.defineProperty(big, 'size', { value: 21 * 1024 * 1024 });
    big.arrayBuffer = vi.fn();
    await expect(measureManuscript(big)).rejects.toThrow('больше 20 МБ');
    expect(big.arrayBuffer).not.toHaveBeenCalled();
  });

  it('старый .doc отклоняется с понятной причиной', async () => {
    await expect(measureManuscript(file('x', 'a.doc'))).rejects.toThrow(/\.doc/);
  });
});

vi.mock('./supabase', () => { throw new Error('счёт рукописи не должен тянуть Supabase'); });
