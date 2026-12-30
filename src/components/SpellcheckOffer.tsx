import { useEffect, useState, type MouseEvent } from 'react';
import { isSpellcheckUndecided, onSpellcheckChange, setSpellcheckEnabled } from '../lib/spellcheckSetting';
import { returnToText } from '../lib/useModalFocus';

/** Вопрос исчезает вместе с кнопкой. Мышью курсор из текста не уходит, а с клавиатуры фокус переходит в текст. */
function answer(enabled: boolean) {
  return {
    onMouseDown: (e: MouseEvent) => e.preventDefault(),
    onClick: (e: MouseEvent<HTMLButtonElement>) => {
      const text = document.activeElement === e.currentTarget
        ? e.currentTarget.closest('.spell-offer')?.parentElement?.querySelector<HTMLElement>('.ProseMirror')
        : null;
      setSpellcheckEnabled(enabled);
      if (text) returnToText(text);
    },
  };
}

/** Разовый вопрос над текстом: без «Включить» рукопись в Яндекс не уходит. */
export function SpellcheckOffer() {
  const [undecided, setUndecided] = useState(isSpellcheckUndecided);
  useEffect(() => onSpellcheckChange(() => setUndecided(isSpellcheckUndecided())), []);

  // Публичное демо: посетитель смотрит на чужой пример, спрашивать его не о чем.
  if (!undecided || window.location.pathname.startsWith('/demo')) return null;

  return (
    <div className="spell-offer" role="group" aria-label="Проверка орфографии">
      <span className="spell-offer__text">
        Проверять орфографию? Текст главы будет отправляться в Яндекс.Спеллер.{' '}
        <a href="/privacy" target="_blank" rel="noreferrer">Подробнее</a>
      </span>
      <span className="spell-offer__actions">
        <button type="button" className="btn btn--primary" {...answer(true)}>Включить</button>
        <button type="button" className="btn btn--ghost" {...answer(false)}>Не надо</button>
      </span>
    </div>
  );
}
