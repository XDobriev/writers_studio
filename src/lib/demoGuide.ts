// Знакомство с демо: три действия в любом порядке. Засчитывается само действие, а не нажатие на подсказку.
// Помним только в браузере посетителя: какие шаги пройдены (localStorage) и открыта ли полоса в этой вкладке.
import { useCallback, useState } from 'react';

export type GuideStep = 'character' | 'relations' | 'map';
export const GUIDE_STEPS: readonly GuideStep[] = ['character', 'relations', 'map'];

const DONE_KEY = 'demo_guide_done';
const VISIT_KEY = 'demo_guide_visit';

function readDone(): GuideStep[] | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(DONE_KEY) ?? 'null');
    return Array.isArray(saved) ? GUIDE_STEPS.filter((s) => saved.includes(s)) : null;
  } catch {
    return null; // повреждено или хранилище недоступно
  }
}
function remember(storage: () => Storage, key: string, value: string) {
  try { storage().setItem(key, value); } catch { /* приватный режим: помним до перезагрузки */ }
}

/** @param fresh посетитель открыл обычное демо, а не ссылку на раздел: тому, кто пришёл за разделом, полоса не нужна. */
export function useDemoGuide(fresh: boolean) {
  const [done, setDone] = useState<GuideStep[]>(() => readDone() ?? []);
  const [open, setOpenState] = useState(() => {
    let visit: string | null = null;
    try { visit = sessionStorage.getItem(VISIT_KEY); } catch { /* недоступно */ }
    const show = visit ? visit === 'open' : fresh && readDone() === null;
    // Сама полоса открывается один раз: дальше её открывает посетитель.
    if (show) {
      remember(() => sessionStorage, VISIT_KEY, 'open');
      if (readDone() === null) remember(() => localStorage, DONE_KEY, '[]');
    }
    return show;
  });

  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    remember(() => sessionStorage, VISIT_KEY, next ? 'open' : 'closed');
  }, []);
  const complete = useCallback((step: GuideStep) => setDone((prev) => {
    if (prev.includes(step)) return prev;
    const next = [...prev, step];
    remember(() => localStorage, DONE_KEY, JSON.stringify(next));
    return next;
  }), []);

  return { done, finished: done.length === GUIDE_STEPS.length, open, setOpen, complete };
}
