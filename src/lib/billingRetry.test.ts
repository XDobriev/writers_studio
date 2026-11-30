import { describe, expect, it } from 'vitest';
import { isDeclined, retryDecision } from '../../supabase/functions/_shared/billingRetry.ts';

// Повтор рекуррентного списания (billing-scheduler): двойное списание хуже пропущенного дня.
describe('retryDecision', () => {
  it('статус неизвестен — откладываем, не списываем', () => {
    expect(retryDecision(null)).toBe('postpone');
  });

  it('прошлый счёт оплачен — не списываем, это потерянный webhook', () => {
    expect(retryDecision({ resultCode: 0, stateCode: 100 })).toBe('paid');
  });

  it.each([5, 20, 50, 80])('прошлый счёт в обработке (State %i) — не списываем', (stateCode) => {
    expect(retryDecision({ resultCode: 0, stateCode })).toBe('in_flight');
  });

  it('прошлый счёт отменён (State 10) — можно списывать', () => {
    expect(retryDecision({ resultCode: 0, stateCode: 10 })).toBe('charge');
  });

  it('операции нет у Робокассы (Result 3) — можно списывать', () => {
    expect(retryDecision({ resultCode: 3, stateCode: null })).toBe('charge');
  });
  it.each([1, 2, 4, 1000])('ошибка запроса (Result %i) откладывает повтор', (resultCode) => {
    expect(retryDecision({ resultCode, stateCode: null })).toBe('postpone');
  });
});

// G-6: письмо «не удалось продлить» — только при явном отказе банка.
describe('isDeclined', () => {
  it('State 10 — отказ', () => {
    expect(isDeclined({ resultCode: 0, stateCode: 10 })).toBe(true);
  });

  it.each([
    ['статус неизвестен', null],
    ['в обработке', { resultCode: 0, stateCode: 5 }],
    ['оплачен', { resultCode: 0, stateCode: 100 }],
    ['операции нет', { resultCode: 3, stateCode: null }],
  ])('%s — не отказ', (_label, state) => {
    expect(isDeclined(state)).toBe(false);
  });
});
