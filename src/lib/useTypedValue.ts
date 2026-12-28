import { useState } from 'react';

/**
 * Поле, значение которого живёт в кэше React Query. Кэш сообщает о правке отдельной задачей, и до
 * неё React возвращал в поле прежний текст: курсор прыгал в конец, быстрая буква терялась.
 * Пока автор в поле, оно показывает набранное, после ухода — снова значение из кэша.
 * `id` — чьё это поле: у другой записи набранное не показывается.
 */
export function useTypedValue(id: string, value: string, onType: (next: string) => void) {
  const [typed, setTyped] = useState<{ id: string; text: string } | null>(null);
  return {
    value: typed?.id === id ? typed.text : value,
    onChange: (next: string) => {
      setTyped({ id, text: next });
      onType(next);
    },
    onBlur: () => setTyped(null),
  };
}
