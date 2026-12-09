import { useEffect, useState } from 'react';
import { isSpellcheckUndecided, onSpellcheckChange, setSpellcheckEnabled } from '../lib/spellcheckSetting';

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
        <button type="button" className="btn btn--primary" onClick={() => setSpellcheckEnabled(true)}>Включить</button>
        <button type="button" className="btn btn--ghost" onClick={() => setSpellcheckEnabled(false)}>Не надо</button>
      </span>
    </div>
  );
}
