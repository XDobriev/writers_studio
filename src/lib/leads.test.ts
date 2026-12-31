import { describe, expect, it } from 'vitest';
import { leadChannel, leadCountry, leadsSince, summarizeLeads, WORK_STEPS, type AdminLead } from './leads';

const NOW = Date.parse('2027-01-20T12:00:00Z');
const lead = (daysAgo: number, over: Partial<AdminLead> = {}): AdminLead => ({
  id: String(daysAgo), email: 'a@example.test', created_at: new Date(NOW - daysAgo * 86_400_000).toISOString(), signup_source: null,
  confirmed: true, has_text: false, activated: false, returned: false, trial: false, trial_auto: false, checkout: false, paid: false,
  own_book: false, imported: false, edited: false, has_hero: false, linked: false, back_next_day: false, back_week: false, back_later: false,
  days_since_start: null, ...over,
});

describe('канал лида', () => {
  it.each([
    [null, 'Не определён'],
    [{ landing: '/' }, 'Прямой заход'],
    [{ landing: '/', referrer: 'yandex.ru' }, 'Яндекс'],
    [{ landing: '/', referrer: 'ya.ru' }, 'Яндекс'],
    [{ landing: '/', referrer: 'zen.yandex.ru' }, 'Дзен'],
    [{ landing: '/', referrer: 'google.kz' }, 'Google'],
    [{ landing: '/', referrer: 'm.vk.com' }, 'VK'],
    [{ landing: '/', referrer: 'org.telegram.messenger' }, 'Telegram'],
    [{ landing: '/', referrer: 'l.instagram.com' }, 'Instagram'],
    [{ landing: '/', referrer: 'author.today' }, 'Author.Today'],
    [{ landing: '/', source: 'authortoday', medium: 'social' }, 'Author.Today'],
    [{ landing: '/', referrer: 'yabloko.example' }, 'yabloko.example'],
    [{ landing: '/', source: 'IG', medium: 'social' }, 'Instagram'],
    [{ landing: '/', source: 'yandex', medium: 'CPC' }, 'Яндекс · реклама'],
    [{ landing: '/share' }, 'Ссылка на книгу'],
    [{ landing: '/share', referrer: 't.me' }, 'Ссылка на книгу'],
    [{ landing: '/invite' }, 'Приглашение соавтора'],
  ])('%j → %s', (source, channel) => {
    expect(leadChannel(source)).toBe(channel);
  });
});

it('страна по поясу; незнакомый пояс не выдаётся за страну', () => {
  expect(leadCountry('Asia/Almaty')).toBe('Казахстан');
  expect(leadCountry('Europe/Minsk')).toBe('Беларусь');
  expect(leadCountry('Europe/Paris')).toBe('Europe/Paris');
  expect(leadCountry(undefined)).toBe('—');
});

describe('сводка по каналам', () => {
  const vk = { source: 'vk', landing: '/' };
  const leads = [
    lead(1, { signup_source: vk, returned: true, paid: true }),
    lead(20, { signup_source: vk, returned: true }),
    lead(21, { signup_source: vk }),
    lead(40),
  ];

  it('первая строка — всего, дальше каналы по числу регистраций', () => {
    expect(summarizeLeads(leads, NOW).map((r) => [r.channel, r.total])).toEqual([['Все каналы', 4], ['VK', 3], ['Не определён', 1]]);
  });

  it('первая неделя не входит в долю вернувшихся, остальные шаги считаются по всем', () => {
    const row = summarizeLeads(leads, NOW)[1];
    expect(row.steps.returned).toEqual({ done: 1, of: 2 });
    expect(row.steps.paid).toEqual({ done: 1, of: 3 });
  });

  it('период', () => {
    expect(leadsSince(leads, 30, NOW)).toHaveLength(3);
    expect(leadsSince(leads, null, NOW)).toHaveLength(4);
  });
});

describe('работа со своей рукописью', () => {
  const count = (leads: AdminLead[], key: string) => summarizeLeads(leads, NOW)[0].work[WORK_STEPS.findIndex((s) => s.key === key)];

  it('импорт с героями — попробовал, но не поправил сам', () => {
    const importer = lead(3, { has_text: true, activated: true, own_book: true, imported: true, has_hero: true, days_since_start: 3 });
    expect(count([importer], 'tried').done).toBe(1);
    expect(count([importer], 'edited').done).toBe(0);
  });

  it('правка без героев и без импорта — и попробовал, и поправил сам', () => {
    const writer = lead(3, { own_book: true, edited: true, days_since_start: 3 });
    expect(count([writer], 'tried').done).toBe(1);
    expect(count([writer], 'edited').done).toBe(1);
  });

  it('возврат на десятый день виден отдельно от недели', () => {
    const late = lead(12, { edited: true, back_later: true, days_since_start: 12 });
    expect(count([late], 'back')).toEqual({ done: 1, of: 1, waiting: 0 });
    expect(count([late], 'back_week')).toEqual({ done: 0, of: 1, waiting: 0 });
    expect(count([late], 'back_later').done).toBe(1);
  });

  it('возвраты считаются от начавших, а кто ещё может вернуться, показан отдельно', () => {
    const leads = [
      lead(30),
      lead(12, { edited: true, days_since_start: 12 }),
      lead(3, { edited: true, days_since_start: 3 }),
      lead(3, { edited: true, back_next_day: true, back_week: true, days_since_start: 3 }),
    ];
    expect(count(leads, 'back')).toEqual({ done: 1, of: 3, waiting: 1 });
    expect(count(leads, 'back_next_day')).toEqual({ done: 1, of: 3, waiting: 0 });
  });
});
