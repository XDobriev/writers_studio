import { describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {} }));

import { DEMO_ARTICLES, DEMO_BOOK_ID, DEMO_CHARACTERS, DEMO_LOCATIONS, DEMO_RELATIONSHIPS, demoChapterId } from './demoBook';
import { demoTargetFromBookLink, readDemoTarget, writeDemoTarget } from './demoLinks';

const [iney, , leto] = DEMO_CHARACTERS;
const read = (query: string) => readDemoTarget(new URLSearchParams(query));
/** Адрес → раздел → адрес. */
const roundtrip = (query: string) => writeDemoTarget(new URLSearchParams(query), read(query)).toString();

describe('ссылки демо', () => {
  it.each([
    '',
    'chapter=3',
    'view=characters&char=iney',
    'view=characters&char=iney&tab=relationships',
    'view=characters&char=iney&tab=relationships&pair=leto',
    'view=characters&char=leto&tab=relationships&pair=iney&at=5',
    'view=characters&char=iney&tab=relationships&at=baseline',
    'view=map',
    'view=map&loc=korna',
    'view=map&loc=seraya-tsaplya',
    'view=timeline',
    'view=encyclopedia',
    'view=encyclopedia&article=kolokolnyy-yazyk',
    'view=structure',
  ])('«%s» открывает раздел и остаётся тем же адресом', (query) => {
    expect(roundtrip(query)).toBe(query);
  });

  it('у каждого места есть имя для ссылки', () => {
    for (const { id } of DEMO_LOCATIONS) {
      expect(writeDemoTarget(new URLSearchParams(), { view: 'map', locId: id }).get('loc')).toMatch(/^[a-z-]+$/);
    }
  });

  it('у каждой статьи тоже', () => {
    for (const { id } of DEMO_ARTICLES) {
      expect(writeDemoTarget(new URLSearchParams(), { view: 'encyclopedia', articleId: id }).get('article')).toMatch(/^[a-z-]+$/);
    }
  });

  it('история пары: порядок героев не важен, вкладка включается сама', () => {
    const pair = DEMO_RELATIONSHIPS[1].id;
    expect(read('view=characters&char=iney&pair=leto')).toMatchObject({ relationId: pair, tab: 'relationships', charId: iney.id });
    expect(read('view=characters&pair=iney&char=leto')).toMatchObject({ relationId: pair, charId: leto.id });
    // Герой не назван — берётся другой участник пары.
    expect(read('view=characters&pair=leto')).toMatchObject({ relationId: pair, charId: iney.id });
  });

  it('прежние ссылки с внутренними id продолжают работать', () => {
    expect(read(`view=characters&char=${leto.id}&tab=relationships`)).toMatchObject({ charId: leto.id, tab: 'relationships' });
    expect(read(`view=map&loc=${DEMO_LOCATIONS[1].id}`)).toMatchObject({ view: 'map', locId: DEMO_LOCATIONS[1].id });
  });

  it('незнакомые значения открывают обычное демо или раздел без них', () => {
    expect(read('view=billing')).toEqual({ view: 'editor', chapterId: undefined });
    expect(read('view=map&loc=atlantis')).toEqual({ view: 'map', locId: null });
    expect(read('view=characters&char=nobody&pair=nobody&at=99')).toEqual({
      view: 'characters', charId: iney.id, tab: 'info', relationId: null, at: '',
    });
  });

  it('незнакомая глава — обычное демо, добавленная посетителем остаётся в адресе', () => {
    expect(read('chapter=99').chapterId).toBeUndefined();
    expect(read('chapter=<b>').chapterId).toBeUndefined();
    const own = crypto.randomUUID();
    expect(roundtrip(`chapter=${own}`)).toBe(`chapter=${own}`);
  });

  it('момент истории остаётся в адресе и на вкладке «Профиль»', () => {
    expect(roundtrip('view=characters&char=iney&at=5')).toBe('view=characters&char=iney&at=5');
  });

  it('метки рекламы переживают переходы между разделами', () => {
    const next = writeDemoTarget(new URLSearchParams('utm_source=dzen&utm_campaign=svyazi&view=map&loc=korna'), { view: 'editor' });
    expect(next.toString()).toBe('utm_source=dzen&utm_campaign=svyazi');
  });
});

describe('ссылки настоящей книги внутри демо', () => {
  const link = (path: string) => demoTargetFromBookLink(`/books/${DEMO_BOOK_ID}/${path}`);

  it('глава, герой, история пары и место', () => {
    expect(link(`editor?chapter=${demoChapterId(6)}`)).toEqual({ view: 'editor', chapterId: demoChapterId(6) });
    expect(link(`characters?char=${iney.id}`)).toMatchObject({ view: 'characters', charId: iney.id, tab: 'info' });
    expect(link(`characters?character=${iney.id}&view=relationships&chapter=${demoChapterId(3)}&relation=r1`))
      .toEqual({ view: 'characters', charId: iney.id, tab: 'relationships', relationId: 'r1', at: demoChapterId(3) });
    expect(link('map?loc=p1')).toEqual({ view: 'map', locId: 'p1' });
    expect(link('timeline')).toEqual({ view: 'timeline' });
    expect(link('encyclopedia?article=a1')).toEqual({ view: 'encyclopedia', articleId: 'a1' });
    expect(link('outline')).toEqual({ view: 'structure' });
    expect(link('corkboard')).toEqual({ view: 'structure' });
  });

  it('закрытый раздел и чужая ссылка — null', () => {
    expect(link('export')).toBeNull();
    expect(demoTargetFromBookLink('/books/other/editor')).toBeNull();
    expect(demoTargetFromBookLink('/dictionary')).toBeNull();
  });
});
