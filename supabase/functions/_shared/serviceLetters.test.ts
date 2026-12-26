// Служебные письма (G-24): тексты, функция service-letters целиком. Условия отправки — supabase/tests/service_letters.sql.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlanLimits } from '../../../src/lib/profiles.ts';
import { serviceLetterEmail, type ServiceLetter } from './serviceLetters.ts';

const NOW = new Date('2026-12-30T09:00:00Z');
const ENDS = '2027-01-01T11:20:00Z';
const letter = (name: ServiceLetter['letter'], variant: string | null = null, ends_at = ENDS) =>
  serviceLetterEmail({ letter: name, ends_at, variant }, NOW);
const ALL = [
  letter('trial_started', 'auto'), letter('trial_started', 'manual'), letter('trial_ending'),
  letter('renewal_cancelled'), letter('pro_ended'), letter('pro_ended', 'declined'),
  letter('welcome'), letter('welcome', 'has_book'),
];

describe('тексты', () => {
  it('темы и даты по Москве', () => {
    expect(ALL.map((m) => m.subject)).toEqual([
      'Неделя Pro включена до 1 января', 'Неделя Pro включена до 1 января', 'Неделя Pro закончится 1 января',
      'Автопродление отключено, Pro до 1 января', 'Pro закончился, книги на месте', 'Pro закончился, книги на месте',
      'Студия открыта', 'Студия открыта',
    ]);
    expect(letter('trial_ending').plaintext).toContain('закончится 1 января в 14:20 по Москве');
    expect(letter('trial_started', 'auto', '2026-12-31T22:00:00Z').subject).toContain('1 января');
  });

  it('начало письма зависит от того, как включилась проба и почему закончился Pro', () => {
    expect(letter('trial_started', 'auto').plaintext).toMatch(/^Вы взялись за свою книгу/);
    expect(letter('trial_started', null).plaintext).toMatch(/^Вы включили/);
    expect(letter('pro_ended').plaintext).toMatch(/^Оплаченный период Pro закончился 1 января,/);
    expect(letter('pro_ended', 'declined').plaintext).toContain('банк отклонил оплату');
  });

  it('отмена из паузы — письмо об отмене, а не «период закончился»', () => {
    const cancelled = letter('pro_ended', 'cancelled');
    expect(cancelled.subject).toBe('Подписка Pro отменена, книги на месте');
    expect(cancelled.plaintext).toMatch(/^Вы отменили подписку Pro\. Новых списаний не будет\./);
    expect(cancelled.plaintext).not.toContain('закончился');
    expect(cancelled.plaintext).not.toContain('₽');
  });

  it('приветствие зовёт создать книгу, а у кого она есть — вернуться к ней', () => {
    const fresh = letter('welcome');
    expect(fresh.plaintext).toContain('дайте книге название');
    expect(fresh.html).toContain('>Создать первую книгу</a>');
    expect(fresh.plaintext).toContain('Создать первую книгу: https://avtorstudio.com/books');
    const started = letter('welcome', 'has_book');
    expect(started.plaintext).toContain('Ваша книга уже на полке');
    expect(started.plaintext).not.toMatch(/дайте книге название|Создать первую книгу/);
    expect(started.html).toContain('>Открыть студию</a>');
    // Почту при регистрации никто не подтверждает: письмо может прийти постороннему.
    for (const m of [fresh, started]) expect(m.plaintext).toContain('Если вы не регистрировались в студии');
  });

  it('далёкая дата годовой подписки названа с годом', () => {
    expect(letter('renewal_cancelled', null, '2027-11-20T09:00:00Z').subject).toBe('Автопродление отключено, Pro до 20 ноября 2027');
  });

  it('без цен и призыва купить: иначе нужно согласие на рассылку', () => {
    for (const m of ALL) {
      expect(m.html + m.plaintext).not.toMatch(/₽|скидк|тариф|купи|оформите|\/offer|pricing/i);
      expect(m.html).toContain('href="https://avtorstudio.com/books"');
      expect(m.plaintext).toContain('support@avtorstudio.com');
    }
  });

  it('лимиты в письмах — действующие лимиты бесплатного плана', () => {
    const free = getPlanLimits(null);
    expect([free.maxBooks, free.maxCharacters, free.maxTimelineEvents, free.maxArticles]).toEqual([1, 3, 10, 10]);
    for (const m of [letter('trial_ending'), letter('pro_ended')]) {
      expect(m.plaintext).toContain('одна книга, в ней 3 героя, 10 событий и 10 статей');
    }
  });
});

describe('service-letters', () => {
  const row = { user_id: 'u1', letter: 'trial_ending', ends_at: ENDS, email: 'author@example.test', variant: null };
  const env: Record<string, string> = {
    SUPABASE_URL: 'https://project.example.test', SUPABASE_SERVICE_ROLE_KEY: 'k', CRON_SECRET: 'cron', RESEND_API_KEY: 'r',
  };

  async function run(body: string, { token = 'cron', rows = [row], mail = 200, claim = 200 } = {}) {
    let handler!: (req: Request) => Promise<Response>;
    const rpc: { name: string; body: unknown }[] = [];
    const sent: { to: string[]; subject: string }[] = [];
    vi.stubGlobal('Deno', { env: { get: (n: string) => env[n] }, serve: (h: typeof handler) => { handler = h; } });
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      const path = new URL(input).pathname;
      const payload = JSON.parse(String(init?.body));
      if (path === '/emails') {
        sent.push(payload);
        return Response.json({}, { status: mail });
      }
      rpc.push({ name: path.replace('/rest/v1/rpc/', ''), body: payload });
      return path.endsWith('claim_service_letters') ? Response.json(claim === 200 ? rows : { message: 'x' }, { status: claim }) : new Response(null, { status: 204 });
    });
    await import('../service-letters/index.ts');
    const res = await handler(new Request(env.SUPABASE_URL, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body }));
    return { status: res.status, body: await res.json(), rpc, sent };
  }

  beforeEach(() => { for (const l of ['log', 'error'] as const) vi.spyOn(console, l).mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetModules(); });

  it('отправляет то, что выбрала база', async () => {
    const r = await run('{}');
    expect(r.body).toEqual({ sent: 1, failed: 0 });
    expect(r.sent).toEqual([expect.objectContaining({ to: ['author@example.test'], subject: 'Неделя Pro закончится 1 января' })]);
    expect(r.rpc).toEqual([{ name: 'claim_service_letters', body: {} }]);
  });

  it('не ушло — отметка снимается, следующий запуск повторит', async () => {
    const r = await run('', { mail: 500 });
    expect(r.body).toEqual({ sent: 0, failed: 1 });
    expect(r.rpc[1]).toEqual({ name: 'release_service_letter', body: { p_user_id: 'u1', p_letter: 'trial_ending', p_ends_at: ENDS } });
  });

  it('проверочные письма уходят на ящик студии, базу не трогают', async () => {
    const r = await run('{"samples":true}');
    expect(r.body).toEqual({ samples: true, sent: 5, failed: 0 });
    expect(new Set(r.sent.flatMap((m) => m.to))).toEqual(new Set(['hello@avtorstudio.com']));
    expect(r.rpc).toEqual([]);
  });

  it.each([
    ['чужой ключ', '{}', { token: 'nope' }, 401],
    ['опечатка в проверочном запросе', '{"sample":true}', {}, 400],
    ['не JSON', 'x', {}, 400],
  ])('%s: ничего не отправлено', async (_n, body, options, status) => {
    const r = await run(body, options);
    expect(r.status).toBe(status);
    expect([...r.sent, ...r.rpc]).toEqual([]);
  });

  it('сбой базы — 500', async () => {
    expect((await run('{}', { claim: 500 })).status).toBe(500);
  });
});
