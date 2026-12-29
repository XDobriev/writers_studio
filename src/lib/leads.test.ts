import { describe, expect, it } from 'vitest';
import { leadChannel, leadCountry, leadsSince, summarizeLeads, type AdminLead } from './leads';

const NOW = Date.parse('2027-01-20T12:00:00Z');
const lead = (daysAgo: number, over: Partial<AdminLead> = {}): AdminLead => ({
  id: String(daysAgo), email: 'a@example.test', created_at: new Date(NOW - daysAgo * 86_400_000).toISOString(), signup_source: null,
  confirmed: true, has_text: false, activated: false, returned: false, trial: false, trial_auto: false, checkout: false, paid: false, ...over,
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
