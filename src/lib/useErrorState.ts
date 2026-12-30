import { useState, useCallback } from 'react';
import { toUserMessage } from './errors';

// setError принимает что угодно (Error, строку из e.message) — в state попадает
// только понятный пользователю текст (см. errors.ts).
export function useErrorState() {
  const [state, setState] = useState<{ text: string; source?: string } | null>(null);

  const setError = useCallback((e: unknown, source?: string) => {
    setState({ text: toUserMessage(e), source });
  }, []);

  const clearError = useCallback(() => {
    setState(null);
  }, []);

  /** Снимает сообщение, только если его поставило одно из этих действий: чужой сбой и уведомление без источника остаются. */
  const clearFailure = useCallback((...sources: string[]) => {
    setState((prev) => (prev?.source && sources.includes(prev.source) ? null : prev));
  }, []);

  return { error: state?.text ?? null, setError, clearError, clearFailure };
}
