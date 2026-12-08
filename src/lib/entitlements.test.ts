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
