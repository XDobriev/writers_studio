import { useEffect, useState } from 'react';
import { getLifetimeSlotsRemaining } from './profiles';

/** Сколько мест Lifetime осталось. `null` — пока грузится или данные недоступны. */
export function useLifetimeSlots(): number | null {
  const [slots, setSlots] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    getLifetimeSlotsRemaining()
      .then((value) => { if (active && value !== null && !Number.isNaN(value)) setSlots(value); })
      .catch(() => { /* счётчик — дополнение, страница работает и без него */ });
    return () => { active = false; };
  }, []);

  return slots;
}
