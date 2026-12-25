import { describe, expect, it } from 'vitest';
import { plural, weeklyReportEmail, type WeeklyStats } from './weeklyReportEmail.ts';
import { founderLetterEmail, FOUNDER_FROM, SUPPORT_REPLY_TO } from './founderLetterEmail.ts';
import { parseFounderLetterRequest } from './founderLetterRequest.ts';

describe('parseFounderLetterRequest', () => {
  const ID = '123e4567-e89b-12d3-a456-426614174000';
  it('без явной команды не отправляет', () => {
    for (const raw of ['', ' ', '{}', '[]', 'x', '{"send":false}', '{"send":"true"}', '{"dry_run":false}', '{"send":true,"dry_run":true}']) {
      expect(parseFounderLetterRequest(raw)).toEqual({ mode: 'invalid' });
    }
  });
  it('dry_run — просмотр, send — рассылка', () => {
    expect(parseFounderLetterRequest('{"dry_run":true}')).toEqual({ mode: 'preview' });
    expect(parseFounderLetterRequest('{"send":true}')).toEqual({ mode: 'send' });
  });
  it('test_user_id — одно письмо', () => {
    expect(parseFounderLetterRequest(`{"test_user_id":"${ID}"}`)).toEqual({ mode: 'test', userId: ID, dryRun: false });
    expect(parseFounderLetterRequest(`{"test_user_id":"${ID}","dry_run":true}`)).toEqual({ mode: 'test', userId: ID, dryRun: true });
    expect(parseFounderLetterRequest('{"test_user_id":"nope"}')).toEqual({ mode: 'invalid' });
  });
});

const UNSUB = 'https://avtorstudio.com/unsubscribe?token=t';

const base: WeeklyStats = {
  name: 'Анна',
  wordsWeek: 4321,
  activeDays: 5,
  streak: 3,
  bookTitle: 'Северный ветер',
  dailyGoal: 1000,
  goalDays: 2,
};

describe('plural', () => {
  it('русские формы', () => {
    const f = (n: number) => plural(n, 'слово', 'слова', 'слов');
    expect([1, 2, 5, 11, 12, 21, 22, 25, 101, 111].map(f)).toEqual(
      ['слово', 'слова', 'слов', 'слов', 'слов', 'слово', 'слова', 'слов', 'слово', 'слов'],
    );
  });
});

describe('weeklyReportEmail', () => {
  it('тема и цифры недели', () => {
    const m = weeklyReportEmail(base, UNSUB);
    expect(m.subject).toBe('Неделя в студии: 4 321 слово');
    expect(m.plaintext).toContain('Дней с текстом: 5 из 7');
    expect(m.plaintext).toContain('Серия: 3 дня подряд');
    expect(m.plaintext).toContain('«Северный ветер»: цель 1 000 слов в день выполнена в 2 днях из 7');
    expect(m.plaintext).toContain(`Отписаться от писем: ${UNSUB}`);
    expect(m.html).toContain(UNSUB);
    expect(m.html).toContain('https://avtorstudio.com/books');
  });

  it('серия из одного дня не упоминается', () => {
    const m = weeklyReportEmail({ ...base, streak: 1 }, UNSUB);
    expect(m.plaintext).not.toContain('Серия');
  });

  it('без книги и цели строки о цели нет', () => {
    const m = weeklyReportEmail({ ...base, bookTitle: null, dailyGoal: null, goalDays: 0 }, UNSUB);
    expect(m.plaintext).not.toContain('цель');
  });

  it('экранирует имя и название в HTML', () => {
    const m = weeklyReportEmail({ ...base, name: '<b>x</b>', bookTitle: '<script>' }, UNSUB);
    expect(m.html).not.toContain('<b>x</b>');
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
  });
});

describe('founderLetterEmail', () => {
  it('личное письмо без кнопки, с отпиской', () => {
    const m = founderLetterEmail('Анна', UNSUB);
    expect(m.subject).toBe('Что мешает писать?');
    expect(m.plaintext).toMatch(/^Анна, здравствуйте\./);
    expect(m.plaintext).toContain('— Хамзат, автор студии');
    expect(m.plaintext).toContain(`Отписаться от писем: ${UNSUB}`);
    expect(m.html).toContain(`<a href="${UNSUB}">Отписаться от писем</a>`);
    // Личное письмо: только текст и одна ссылка.
    expect(m.html).not.toMatch(/<img|<table|style=/);
    expect(m.html.match(/<a /g)).toHaveLength(1);
  });

  it('отправитель и адрес для ответа по решениям email-map', () => {
    expect(FOUNDER_FROM).toBe('Хамзат из Авторской студии <studio@avtorstudio.com>');
    expect(SUPPORT_REPLY_TO).toBe('support@avtorstudio.com');
  });

  it('экранирует имя', () => {
    expect(founderLetterEmail('<i>', UNSUB).html).not.toContain('<i>,');
  });
});
