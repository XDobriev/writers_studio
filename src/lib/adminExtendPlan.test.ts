import { describe, expect, it } from 'vitest';
import { EXTEND_PLAN_DAYS, isExtendPlanDays } from './admin';

describe('сроки выдачи Pro в админке', () => {
  it('предлагает 7, 30, 60 и 90 дней', () => {
    expect([...EXTEND_PLAN_DAYS]).toEqual([7, 30, 60, 90]);
  });

  it('принимает только предложенные сроки', () => {
    for (const d of EXTEND_PLAN_DAYS) expect(isExtendPlanDays(d)).toBe(true);
  });

  it('отклоняет всё остальное, включая отрицательные и дробные дни', () => {
    for (const d of [0, -7, 1, 8, 45, 365, 7.5, NaN, Infinity]) expect(isExtendPlanDays(d)).toBe(false);
  });
});
