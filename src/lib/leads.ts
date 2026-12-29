// Лиды для админки: канал по источнику регистрации и сводка шагов по каналам. Строки отдаёт RPC get_admin_leads.
import type { SignupSource } from './signupSource';

export type LeadStep = 'confirmed' | 'has_text' | 'activated' | 'returned' | 'trial' | 'trial_auto' | 'checkout' | 'paid';

export interface AdminLead extends Record<LeadStep, boolean> {
  id: string;
  email: string;
  created_at: string;
  signup_source: SignupSource | null;
}

/** По порядку пути. Шаги не строго вложены: пробу можно включить, ничего не написав. */
export const LEAD_STEPS: { key: LeadStep; label: string; hint: string }[] = [
  { key: 'confirmed', label: 'Почта', hint: 'адрес подтверждён; у Telegram и VK — сразу' },
  { key: 'has_text', label: 'Текст', hint: 'в своей книге есть слова, написанные или импортированные' },
  { key: 'trial_auto', label: 'Проба сама', hint: 'Pro на 7 дней включился сам: от 500 слов в своей книге или импорт' },
  { key: 'activated', label: 'Активация', hint: 'от 500 слов и двух героев в своих книгах' },
  { key: 'returned', label: 'Вернулся', hint: 'писал ещё хотя бы в один день за неделю после регистрации; пока неделя не прошла, человек в этот столбец не входит' },
  { key: 'trial', label: 'Проба вручную', hint: 'сам включил 7 дней Pro у замка' },
  { key: 'checkout', label: 'Счёт', hint: 'дошёл до оплаты' },
  { key: 'paid', label: 'Оплата', hint: 'деньги получены хотя бы раз' },
];

const DAY_MS = 24 * 60 * 60 * 1000;

// Порядок важен: Дзен живёт и на поддомене Яндекса.
const SITES: [RegExp, string][] = [
  [/^dzen(\.ru)?$|^zen\.yandex\./, 'Дзен'],
  [/^ya(\.ru)?$|^yandex$|(^|\.)yandex\./, 'Яндекс'],
  [/^google$|(^|\.)google\./, 'Google'],
  [/^(vk|vkontakte)$|(^|\.)vk\.(com|ru)$|^com\.vkontakte\./, 'VK'],
  [/^(tg|telegram)$|^t\.me$|(^|\.)telegram\.org$|^org\.telegram\./, 'Telegram'],
  [/^(ig|instagram)$|(^|\.)instagram\.com$/, 'Instagram'],
  [/^(yt|youtube)$|(^|\.)youtube\.com$|^youtu\.be$/, 'YouTube'],
  [/^authortoday$|(^|\.)author\.today$/, 'Author.Today'],
];

const ADS = /^(cpc|ppc|cpm|paid|ads?)$/i;

function siteName(value: string): string {
  const key = value.toLowerCase();
  return SITES.find(([pattern]) => pattern.test(key))?.[1] ?? key;
}

export function leadChannel(source: SignupSource | null): string {
  if (!source) return 'Не определён';
  if (source.source) return siteName(source.source) + (ADS.test(source.medium ?? '') ? ' · реклама' : '');
  if (source.landing === '/share') return 'Ссылка на книгу';
  if (source.landing === '/invite') return 'Приглашение соавтора';
  return source.referrer ? siteName(source.referrer) : 'Прямой заход';
}

const COUNTRY_ZONES: Record<string, string> = {
  Казахстан: 'Almaty Qyzylorda Qostanay Aqtobe Aqtau Atyrau Oral',
  Беларусь: 'Minsk',
  Россия: 'Moscow Kaliningrad Simferopol Volgograd Kirov Astrakhan Saratov Ulyanovsk Samara Yekaterinburg Omsk Novosibirsk Barnaul Tomsk Novokuznetsk Krasnoyarsk Irkutsk Chita Yakutsk Khandyga Vladivostok Ust-Nera Magadan Sakhalin Srednekolymsk Kamchatka Anadyr',
  Украина: 'Kyiv Kiev',
  Грузия: 'Tbilisi',
  Армения: 'Yerevan',
  Азербайджан: 'Baku',
  Узбекистан: 'Tashkent Samarkand',
  Киргизия: 'Bishkek',
  Молдавия: 'Chisinau',
  Германия: 'Berlin Busingen',
};

/** Страна по часовому поясу, приблизительно. Незнакомый пояс показывается как есть. */
export function leadCountry(tz: string | undefined): string {
  if (!tz) return '—';
  const city = tz.split('/').pop() ?? tz;
  return Object.keys(COUNTRY_ZONES).find((country) => COUNTRY_ZONES[country].split(' ').includes(city)) ?? tz;
}

/** База считает календарные дни: седьмой после регистрации заканчивается не позже чем через 8 суток. */
export function isFirstWeek(lead: AdminLead, now: number): boolean {
  return now - Date.parse(lead.created_at) < 8 * DAY_MS;
}

export interface ChannelSummary {
  channel: string;
  total: number;
  steps: Record<LeadStep, { done: number; of: number }>;
}

function summarize(channel: string, leads: AdminLead[], now: number): ChannelSummary {
  const steps = {} as ChannelSummary['steps'];
  for (const { key } of LEAD_STEPS) {
    // Незакрытая неделя не идёт ни в числитель, ни в знаменатель: иначе доля вернувшихся исказится.
    const counted = key === 'returned' ? leads.filter((l) => !isFirstWeek(l, now)) : leads;
    steps[key] = { done: counted.filter((l) => l[key]).length, of: counted.length };
  }
  return { channel, total: leads.length, steps };
}

/** Первая строка — все каналы вместе, дальше по убыванию регистраций. */
export function summarizeLeads(leads: AdminLead[], now: number): ChannelSummary[] {
  const groups = new Map<string, AdminLead[]>();
  for (const lead of leads) {
    const channel = leadChannel(lead.signup_source);
    const group = groups.get(channel);
    if (group) group.push(lead);
    else groups.set(channel, [lead]);
  }
  return [
    summarize('Все каналы', leads, now),
    ...[...groups].map(([channel, group]) => summarize(channel, group, now)).sort((a, b) => b.total - a.total),
  ];
}

export function leadsSince(leads: AdminLead[], days: number | null, now: number): AdminLead[] {
  return days === null ? leads : leads.filter((l) => now - Date.parse(l.created_at) < days * DAY_MS);
}
