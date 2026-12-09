import { describe, expect, it } from 'vitest';
import { DEMO_DICTIONARY, withDemoDictionary } from './sample';

// Яндекс.Спеллер помечает эти формы названий мира (проверено 2026-12-09); в демо они не должны подчёркиваться.
describe('DEMO_DICTIONARY', () => {
  it.each(['корна', 'корны', 'терее', 'терей', 'сольву'])('содержит «%s»', (word) => {
    expect(DEMO_DICTIONARY).toContain(word);
  });
});

describe('withDemoDictionary', () => {
  it('в демо-книге добавляет слова мира к личному словарю', () => {
    expect(withDemoDictionary(['своё'], true)).toEqual(expect.arrayContaining(['корна', 'своё']));
  });

  it('в обычной книге оставляет только личный словарь', () => {
    expect(withDemoDictionary(['своё'], false)).toEqual(['своё']);
  });
});
