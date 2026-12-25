import { plural } from '../lib/i18n';
import type { FoundHero } from '../lib/findHeroes';
import { nameWordForms, normalizeName } from '../lib/nameForms';

export interface ChapterVolume {
  title: string;
  words: number;
}

/** Короткая глава с одним упоминанием не должна выглядеть самой насыщенной. */
const MIN_WORDS = 300;

function bars(hero: FoundHero, chapters: readonly ChapterVolume[]) {
  const density = hero.perChapter.map((n, i) => n / Math.max(MIN_WORDS, chapters[i].words));
  const top = Math.max(...density);
  return density.map((d) => (d ? Math.round(22 + (78 * d) / top) : 0));
}

function Quote({ hero }: { hero: FoundHero }) {
  const forms = nameWordForms(hero.name.split(' ')[0]);
  const word = [...hero.snippet.matchAll(/[А-ЯЁа-яё-]+/g)].find((m) => forms.includes(normalizeName(m[0])));
  if (!word) return <p className="fh-quote">{hero.snippet}</p>;
  const end = word.index + word[0].length;
  return (
    <p className="fh-quote">{hero.snippet.slice(0, word.index)}<mark>{word[0]}</mark>{hero.snippet.slice(end)}</p>
  );
}

/** Строка найденного героя: отметка, упоминания по главам и уточнение «кто это». */
export function FoundHeroRow({ hero, others, chapters, checked, disabled, busy, open, onToggle, onOpen, onMerge, onRemove }: {
  hero: FoundHero;
  others: readonly FoundHero[];
  chapters: readonly ChapterVolume[];
  checked: boolean;
  disabled: boolean;
  /** Герои добавляются: список менять нельзя. */
  busy: boolean;
  open: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onMerge: (into: string) => void;
  onRemove: () => void;
}) {
  const id = `hero-${hero.key.replace(/\s/g, '_')}`;
  const inChapters = hero.perChapter.flatMap((n, i) => (n ? [i + 1] : []));
  return (
    <li className={checked ? 'fh-item' : 'fh-item fh-item--off'}>
      <div className="fh-row">
        <input type="checkbox" className="as-checkbox" id={id} checked={checked} disabled={disabled} onChange={onToggle} />
        <label className="fh-name" htmlFor={id}>
          <b>{hero.name}</b>
          {hero.also.length > 0 && <small>и {hero.also.join(', ')}</small>}
          <small>
            {hero.count.toLocaleString('ru-RU')} {plural(hero.count, 'упоминание', 'упоминания', 'упоминаний')}, {inChapters.length} {plural(inChapters.length, 'глава', 'главы', 'глав')}
          </small>
        </label>
        <div className={chapters.length > 60 ? 'fh-bars fh-bars--dense' : 'fh-bars'} role="img" aria-label={`Встречается в главах: ${inChapters.join(', ')}`}>
          {bars(hero, chapters).map((v, i) => (
            <i key={i} style={{ '--v': `${v}%` } as React.CSSProperties} title={`${chapters[i].title}: ${hero.perChapter[i]}`} />
          ))}
        </div>
        <button type="button" id={`${id}-who`} className="fh-who" disabled={busy} aria-expanded={open} aria-label={`${hero.name}: ${open ? 'свернуть' : 'кто это?'}`} onClick={onOpen}>
          {open ? 'Свернуть' : 'Кто это?'}
        </button>
      </div>
      {open && (
        <div className="fh-open">
          <Quote hero={hero} />
          <div className="fh-fix">
            {others.length > 0 && (
              <>
                <label htmlFor={`${id}-same`}>Это тот же герой, что и</label>
                <select id={`${id}-same`} value="" onChange={(e) => onMerge(e.target.value)}>
                  <option value="" disabled>выберите…</option>
                  {others.map((o) => <option key={o.key} value={o.key}>{o.name}</option>)}
                </select>
              </>
            )}
            <button type="button" className="btn" onClick={onRemove}>Это не герой</button>
          </div>
        </div>
      )}
    </li>
  );
}
