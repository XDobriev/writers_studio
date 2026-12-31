import type { FoundHero } from '../lib/findHeroes';
import { nameWordForms, normalizeName } from '../lib/nameForms';
import type { SameHeroQuestion } from '../lib/sameHero';

/** Фраза из рукописи с выделенным именем героя. */
export function HeroQuote({ hero }: { hero: FoundHero }) {
  const forms = nameWordForms(hero.name.split(' ')[0]);
  const word = [...hero.snippet.matchAll(/\p{L}+(?:[-'’](?!s\b)\p{L}+)*/gu)].find((m) => forms.includes(normalizeName(m[0])));
  return <Marked text={hero.snippet} mark={word?.[0]} at={word?.index} />;
}

function Marked({ text, mark, at = mark ? text.indexOf(mark) : -1 }: { text: string; mark?: string; at?: number }) {
  if (!mark || at < 0) return <p className="fh-quote">{text}</p>;
  return <p className="fh-quote">{text.slice(0, at)}<mark>{mark}</mark>{text.slice(at + mark.length)}</p>;
}

/** «Петруша» и «Петр Андреич» — один человек? По вопросу за раз, без ответа ничего не меняется. */
export function SameHeroCard({ question, left, busy, onSame, onDifferent }: {
  question: SameHeroQuestion;
  /** Сколько вопросов ещё останется. */
  left: number;
  busy: boolean;
  onSame: () => void;
  onDifferent: () => void;
}) {
  const { into, from, together } = question;
  // key: зажатый Enter не должен ответить и на следующий вопрос.
  const id = `${into.key}|${from.key}`;
  return (
    <section className="fh-same" aria-labelledby="fh-same">
      <h2 className="fh-h3" id="fh-same" tabIndex={-1}>«{into.name}» и «{from.name}» — один человек?</h2>
      {together ? <Marked text={together.quote} mark={together.mark} /> : <><HeroQuote hero={into} /><HeroQuote hero={from} /></>}
      <div className="fh-same-acts">
        <button key={`same ${id}`} type="button" className="btn" disabled={busy} onClick={onSame}>Один человек</button>
        <button key={`different ${id}`} type="button" className="btn" disabled={busy} onClick={onDifferent}>Разные люди</button>
        {left > 0 && <span>Ещё вопросов: {left}</span>}
      </div>
    </section>
  );
}
