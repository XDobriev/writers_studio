import { describe, expect, it } from 'vitest';
import { deriveEntitlements } from './profiles';

const now = new Date('2030-06-01T12:00:00Z');
const base = { plan: 'free', plan_expires_at: null as string | null };

describe('deriveEntitlements', () => {
  it('null и undefined — Free без подписки', () => {
    for (const p of [null, undefined]) {
      const e = deriveEntitlements(p, now);
      expect(e).toMatchObject({
        plan: 'free', isPro: false, planExpiresAt: null, planInterval: 'monthly', annualRenewal: null,
        isTrial: false, trialEndsAt: null, grandfathered: false, hasRecurring: false,
        renewalFailed: false, renewalPending: false, cancelAtPeriodEnd: false,
      });
      expect(e.limits.canExportRich).toBe(false);
    }
  });

  it('профиля нет (null) — лимиты Free; ещё не загружен (undefined) — создавать не мешаем', () => {
    expect(deriveEntitlements(null, now).limits.maxBooks).toBe(1);
    expect(deriveEntitlements(undefined, now).limits.maxBooks).toBe(Infinity);
  });

  it('активный триал: plan free в профиле, но Pro-доступ', () => {
    const e = deriveEntitlements({ ...base, trial_ends_at: '2030-06-05T00:00:00Z' }, now);
    expect(e).toMatchObject({ plan: 'pro', isPro: true, isTrial: true, trialEndsAt: '2030-06-05T00:00:00Z' });
    expect(e.limits.canExportRich).toBe(true);
  });

  it('истёкший триал — Free', () => {
    const e = deriveEntitlements({ ...base, trial_ends_at: '2030-05-01T00:00:00Z' }, now);
    expect(e).toMatchObject({ plan: 'free', isPro: false, isTrial: false });
  });

  it('активный pro', () => {
    const e = deriveEntitlements({ plan: 'pro', plan_expires_at: '2030-07-01T00:00:00Z', plan_interval: 'annual', grandfathered: true, recurring_inv_id: '1' }, now);
    expect(e).toMatchObject({ plan: 'pro', isPro: true, isTrial: false, planInterval: 'annual', grandfathered: true, hasRecurring: true });
    expect(e.limits.maxBooks).toBe(Infinity);
  });

  it('истёкший pro — Free, даже если в профиле plan = pro', () => {
    const e = deriveEntitlements({ plan: 'pro', plan_expires_at: '2030-05-01T00:00:00Z' }, now);
    expect(e).toMatchObject({ plan: 'free', isPro: false, planExpiresAt: '2030-05-01T00:00:00Z' });
  });

  it('lifetime', () => {
    const e = deriveEntitlements({ plan: 'lifetime', plan_expires_at: null }, now);
    expect(e).toMatchObject({ plan: 'lifetime', isPro: true });
  });

  it('сбой автопродления: pro истёк, счёт есть, попытки были', () => {
    const e = deriveEntitlements({ plan: 'pro', plan_expires_at: '2030-05-30T00:00:00Z', recurring_inv_id: '1', billing_attempts: 2 }, now);
    expect(e).toMatchObject({ renewalFailed: true, renewalPending: false, plan: 'free', isPro: false });
  });

  it('списание в процессе: pro сохраняется после срока', () => {
    const e = deriveEntitlements({ plan: 'pro', plan_expires_at: '2030-05-30T00:00:00Z', recurring_inv_id: '1', billing_attempts: 1, renewal_pending: true }, now);
    expect(e).toMatchObject({ renewalPending: true, renewalFailed: false, plan: 'pro', isPro: true });
  });

  it('отмена на конец периода: Pro до expires_at, продление не ждём', () => {
    const e = deriveEntitlements({ plan: 'pro', plan_expires_at: '2030-07-01T00:00:00Z', recurring_inv_id: '1', cancel_at_period_end: true, renewal_pending: true }, now);
    expect(e).toMatchObject({ cancelAtPeriodEnd: true, renewalPending: false, isPro: true });
  });

  it('график перехода на годовой тариф', () => {
    const e = deriveEntitlements({ plan: 'pro', plan_expires_at: '2030-07-01T00:00:00Z', annual_renewal_at: '2030-07-01T00:00:00Z', annual_renewal_amount: 3490 }, now);
    expect(e.annualRenewal).toEqual({ date: '2030-07-01T00:00:00Z', amount: 3490 });
  });
});

describe('deriveEntitlements: пауза подписки', () => {
  const paused = {
    plan: 'pro', recurring_inv_id: '1', billing_attempts: 0, cancel_at_period_end: false,
    plan_expires_at: '2030-05-20T00:00:00Z', paused_until: '2030-07-20T00:00:00Z',
  };

  it('после конца периода — Free, карта на месте, это не сбой продления', () => {
    const e = deriveEntitlements(paused, now);
    expect(e).toMatchObject({ plan: 'free', isPro: false, hasRecurring: true, renewalFailed: false });
    expect(e.pause).toEqual({ until: '2030-07-20T00:00:00Z', state: 'paused' });
  });

  it('пока период оплачен — Pro и пауза впереди', () => {
    const e = deriveEntitlements({ ...paused, plan_expires_at: '2030-06-20T00:00:00Z' }, now);
    expect(e).toMatchObject({ plan: 'pro', pause: { state: 'paused' } });
  });

  it('в день списания по Москве и после возврата — ждём списания', () => {
    // 21:30 UTC 31 мая — это уже 1 июня в Москве, то есть «сегодня».
    for (const paused_until of ['2030-05-31T21:30:00Z', '2030-06-01T20:00:00Z', '2030-05-25T00:00:00Z']) {
      expect(deriveEntitlements({ ...paused, paused_until }, now).pause?.state).toBe('due');
    }
    expect(deriveEntitlements({ ...paused, paused_until: '2030-06-01T21:30:00Z' }, now).pause?.state).toBe('paused');
  });

  it('списание после паузы не прошло', () => {
    const e = deriveEntitlements({ ...paused, paused_until: '2030-05-30T00:00:00Z', billing_attempts: 1 }, now);
    expect(e).toMatchObject({ renewalFailed: true, pause: { state: 'failed' } });
  });

  it.each([
    ['отменена', { cancel_at_period_end: true }],
    ['без карты', { recurring_inv_id: null }],
    ['уже Free', { plan: 'free' }],
    ['Lifetime', { plan: 'lifetime' }],
    ['идёт списание', { renewal_pending: true, billing_attempts: 1 }],
    ['паузы нет', { paused_until: null }],
  ])('не пауза: %s', (_name, patch) => {
    expect(deriveEntitlements({ ...paused, ...patch }, now).pause).toBeNull();
  });
});
