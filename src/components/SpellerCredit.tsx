import type { CSSProperties } from 'react';

// Подпись по п. 3.8 условий API Яндекс.Спеллера (https://yandex.ru/legal/speller_api/):
// дословный текст и ссылка; шрифт не меньше основного и того же цвета —
// это задаёт место, где подпись стоит, поэтому здесь цвет и размер наследуются.
export function SpellerCredit({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <a
      href="http://api.yandex.ru/speller/"
      target="_blank"
      rel="noreferrer"
      className={className}
      style={{ color: 'inherit', textDecoration: 'underline', ...style }}
    >
      Проверка правописания: Яндекс.Спеллер
    </a>
  );
}
