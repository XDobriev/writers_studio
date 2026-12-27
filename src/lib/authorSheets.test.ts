import { describe, expect, it } from 'vitest';
import { a4Pages, approxWords, formatSheets, parseChars, sheetUnit } from './authorSheets';

describe('объём в авторских листах', () => {
  it.each([
    [312_000, '7,8'], [400_000, '10'], [40_000, '1'], [5_277, '0,13'],
    [39_999, '1'], [45, 'меньше 0,01'], [0, '—'], [40_000_000, '1\u00a0000'],
    [46_000, '1,15'], [313_900, '7,85'], [41_000, '1,03'],
  ])('%i знаков → %s', (chars, text) => expect(formatSheets(chars)).toBe(text));

  it.each([
    [40_000, 'авторский лист'], [80_000, 'авторских листа'], [200_000, 'авторских листов'],
    [840_000, 'авторский лист'], [312_000, 'авторского листа'], [45, 'авторского листа'], [0, 'авторских листов'],
    [40_100, 'авторский лист'], [41_000, 'авторского листа'],
  ])('единица согласуется с показанным числом: %i → %s', (chars, unit) => expect(sheetUnit(chars)).toBe(unit));

  it('страница А4 — 1 800 знаков, меньше одной не показываем', () => {
    expect(a4Pages(312_000)).toBe(173);
    expect(a4Pages(1_800)).toBe(1);
    expect(a4Pages(45)).toBe(1);
    expect(a4Pages(0)).toBe(0);
  });

  it('число берётся и из вставленного с пробелами, точками и словами текста', () => {
    expect(parseChars('312 000 знаков')).toBe(312_000);
    expect(parseChars('312.000')).toBe(312_000);
    expect(parseChars('312\u00a0000')).toBe(312_000);
    expect(parseChars('1,250,000')).toBe(1_250_000);
    expect(parseChars('Знаков (с пробелами): 312 000')).toBe(312_000);
    // Стёрли одну цифру в уже отформатированном числе.
    expect(parseChars('312 00')).toBe(31_200);
    expect(parseChars('нет')).toBe(0);
    expect(parseChars('9'.repeat(30))).toBe(999_999_999);
  });

  it.each([
    ['312 тыс', 312_000], ['312,5 тыс. знаков', 312_500], ['312к', 312_000], ['1.2 млн', 1_200_000], ['312 килобайт', 312],
  ])('тысячи и миллионы словами: %s → %i', (input, chars) => expect(parseChars(input)).toBe(chars));

  it('из двух чисел берётся первое, дробная часть знаков отбрасывается', () => {
    expect(parseChars('312 000 знаков, 48 000 слов')).toBe(312_000);
    expect(parseChars('312000.50')).toBe(312_000);
  });

  it('слова по числу знаков — оценка: до сотен, а в коротком тексте точнее', () => {
    expect(approxWords(312_000)).toBe(48_000);
    expect(approxWords(3_000)).toBe(460);
    expect(approxWords(300)).toBe(46);
    expect(approxWords(1)).toBe(1);
    expect(approxWords(0)).toBe(0);
  });
});
