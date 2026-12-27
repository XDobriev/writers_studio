// Живая карта на лендинге: место показывает главы, где оно упоминается, и героев этих глав.
import { useState } from 'react';
import { chapterTitle, LANDING_CAST, LANDING_PLACES, placeNote } from '../data/landingPlaces';

export function LandingMap() {
  // Корна упоминается чаще других: связь места с главами видна без нажатия.
  const [active, setActive] = useState('Корна');
  const place = LANDING_PLACES.find((p) => p.name === active)!;
  return (
    <div className="lnd-map">
      <div className="lnd-map__field" role="group" aria-label="Места на карте">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className="lnd-map__river" d="M45 0 C52 18 42 30 48 46 S44 78 52 100" />
          <path className="lnd-map__road" d="M14 68 Q24 44 37 34 Q50 42 60 62" />
          <path className="lnd-map__road lnd-map__road--lost" d="M60 62 Q76 52 84 22" />
        </svg>
        {LANDING_PLACES.map((p) => (
          <button key={p.name} type="button" aria-pressed={p.name === active} onClick={() => setActive(p.name)} style={{ left: `${p.x}%`, top: `${p.y}%` }}>
            <span className="lnd-map__pin" aria-hidden="true">{p.glyph}</span>
            <span className="lnd-map__name">{p.name}</span>
          </button>
        ))}
      </div>
      <div className="lnd-map__info" aria-live="polite">
        <div>
          <p className="lnd-map__place">{place.name}</p>
          <p className="lnd-map__note">{placeNote(place.name)}</p>
        </div>
        <ul aria-label="Упоминается в главах">
          {place.chapters.map((num) => (
            <li key={num}>
              <span className="lnd-map__num">Гл. {String(num).padStart(2, '0')}</span>
              <span className="lnd-map__chapter">{chapterTitle(num)}</span>
              <span className="lnd-map__cast">{LANDING_CAST[num]}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
