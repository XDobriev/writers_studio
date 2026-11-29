// Решение billing-scheduler о повторе списания, когда прошлый дочерний счёт ещё не подтверждён.
// Чистый модуль без импортов — его импортирует unit-тест (billingRetry.test.ts).
// Коды State — см. fetchOpState в robokassa.ts.

type OpState = { resultCode: number | null; stateCode: number | null };

// OpStateExt: Result 3 — счёт не найден. State 10/60 — деньги не получены или возвращены.
const IN_FLIGHT = [5, 20, 50, 80];

export function retryDecision(state: OpState | null): 'charge' | 'postpone' | 'in_flight' | 'paid' {
  if (!state) return 'postpone';
  if (state.resultCode === 3) return 'charge';
  if (state.resultCode !== 0 || state.stateCode === null) return 'postpone';
  if (state.stateCode === 10 || state.stateCode === 60) return 'charge';
  if (state.stateCode === 100) return 'paid';
  return IN_FLIGHT.includes(state.stateCode) ? 'in_flight' : 'postpone';
}

/** Банк отклонил прошлое списание (State 10) — повод сказать пользователю (G-6). */
export function isDeclined(state: OpState | null): boolean {
  return state !== null && state.resultCode === 0 && state.stateCode === 10;
}
