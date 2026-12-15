import { useEffect, useState } from 'react';

const NAME_SETTLE_MS = 600;

/** Имя в поле набирают по буквам: возвращает значение, когда ввод остановился. */
export function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), NAME_SETTLE_MS);
    return () => clearTimeout(id);
  }, [value]);
  return settled;
}
