import { describe, expect, it } from 'vitest';
import type { Profile } from './profiles';
import { canAutoStartTrial, startsAutoTrial, trialNotice } from './proTrial';

const book = (over = {}) => ({ user_id: 'u1', is_sample: false, words: 0, imported_words: 0, ...over });
const profile = (over: Partial<Profile> = {}) => ({ plan: 'free', plan_expires_at: null, trial_started_at: null, trial_ends_at: null, trial_used: false, ...over }) as Profile;
const now = new Date('2027-01-10T12:00:00Z');

describe('когда проба включается сама', () => {
  it('от 500 слов в своей книге или после импорта', () => {
    expect(startsAutoTrial(book({ words: 499 }), 'u1')).toBe(false);
    expect(startsAutoTrial(book({ words: 500 }), 'u1')).toBe(true);
    expect(startsAutoTrial(book({ words: 40, imported_words: 40 }), 'u1')).toBe(true);
  });
  it('учебная, чужая и опустевшая книга не считаются', () => {
    expect(startsAutoTrial(book({ words: 900, is_sample: true }), 'u1')).toBe(false);
    expect(startsAutoTrial(book({ words: 900 }), 'u2')).toBe(false);
    expect(startsAutoTrial(book({ imported_words: 40 }), 'u1')).toBe(false);
  });
  it('один раз и только на бесплатном тарифе', () => {
    expect(canAutoStartTrial(profile())).toBe(true);
    expect(canAutoStartTrial(profile({ trial_used: true }))).toBe(false);
    expect(canAutoStartTrial(profile({ plan: 'pro', plan_expires_at: '2020-01-01T00:00:00Z' }))).toBe(false);
    expect(canAutoStartTrial(undefined)).toBe(false);
  });
});

describe('что сказать о пробе', () => {
  it('идёт, закончилась недавно, закончилась давно', () => {
    expect(trialNotice(profile({ trial_ends_at: '2027-01-12T00:00:00Z' }), now)?.kind).toBe('active');
    expect(trialNotice(profile({ trial_ends_at: '2027-01-09T00:00:00Z' }), now)?.kind).toBe('ended');
    expect(trialNotice(profile({ trial_ends_at: '2026-12-20T00:00:00Z' }), now)).toBeNull();
    expect(trialNotice(profile(), now)).toBeNull();
  });
  it('после покупки и при истёкшем платном Pro молчит', () => {
    const trial_ends_at = '2027-01-09T00:00:00Z';
    expect(trialNotice(profile({ plan: 'lifetime', trial_ends_at }), now)).toBeNull();
    expect(trialNotice(profile({ plan: 'pro', plan_expires_at: '2027-02-09T00:00:00Z', trial_ends_at }), now)).toBeNull();
    expect(trialNotice(profile({ plan: 'pro', plan_expires_at: '2027-01-09T00:00:00Z', trial_ends_at }), now)).toBeNull();
  });
});
