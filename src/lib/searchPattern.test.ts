import { describe, expect, it } from 'vitest';
import { searchPattern } from './searchPattern';

/** Что найдено в строке — теми же флагами, что у prosemirror-search. */
const found = (query: string, text: string): string | null => {
  const source = searchPattern(query);
  return source === null ? null : new RegExp(source, 'iu').exec(text)?.[0] ?? null;
};

describe('searchPattern', () => {
  it('ищет часть слова без учёта регистра', () => {
    expect(found('кот', 'Мой КотЁнок спит')).toBe('Кот');
  });

  it('«ё» и «е» равны в обе стороны', () => {
    expect(found('ёлка', 'Елка стоит')).toBe('Елка');
    expect(found('елка', 'ЁЛКА')).toBe('ЁЛКА');
  });

  it('разложенные «ё» и «й» (два кодовых знака) находятся', () => {
    expect(found('\u0451лка', '\u0435\u0308лка')).toBe('\u0435\u0308лка');
    expect(found('кра\u0439', 'кра\u0439 леса')).toBe('кра\u0439');
    expect(found('кра\u0439', 'кра\u0438\u0306')).toBe('кра\u0438\u0306');
  });

  it('обычный и неразрывный пробелы равны, лишние пробелы не мешают', () => {
    expect(found('в доме', 'в\u00a0доме')).toBe('в\u00a0доме');
    expect(found('в\u00a0доме', 'в доме')).toBe('в доме');
    expect(found('в доме', 'в  доме')).toBe('в  доме');
  });

  it('кавычки равны между собой, дефис и тире тоже', () => {
    for (const q of ['«да»', '"да"', '„да“']) expect(found(q, 'сказал «да»')).toBe('«да»');
    for (const dash of ['-', '–', '—']) expect(found(`он ${dash} кот`, 'он — кот')).toBe('он — кот');
    expect(found('кто—то', 'кто-то')).toBe('кто-то');
  });

  it('мягкий перенос не мешает ни в тексте, ни в запросе', () => {
    expect(found('перенос', 'пере\u00adнос')).toBe('пере\u00adнос');
    expect(found('пере\u00adнос', 'перенос')).toBe('перенос');
  });

  it('знаки regexp ищутся буквально', () => {
    expect(found('что?..', 'что?.. вот')).toBe('что?..');
    expect(found('(а) [б] {в} a+b*c^d$e|f/g\\h', 'x (а) [б] {в} a+b*c^d$e|f/g\\h')).toBe('(а) [б] {в} a+b*c^d$e|f/g\\h');
  });

  it('короче двух знаков не ищет', () => {
    expect(searchPattern('')).toBeNull();
    expect(searchPattern('к')).toBeNull();
    expect(searchPattern('  к  ')).toBeNull();
    expect(searchPattern('ко')).not.toBeNull();
  });
});
