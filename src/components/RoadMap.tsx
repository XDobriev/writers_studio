// Дорожная карта в виде карты мира студии: точка — месяц, нажатие показывает, что тогда вышло.
// Мест шесть (ROAD_SLOTS): новый месяц занимает последнее место, рисунок не меняется.
import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { roadStops } from '../data/releases';

const STOPS = roadStops();

/** Места точек: [x, y] в поле 1158×520 на широком экране и 356×810 на узком. */
const WIDE_AT = [[96, 392], [246, 262], [392, 392], [548, 212], [704, 344], [842, 196]];
const NARROW_AT = [[250, 712], [108, 618], [250, 524], [108, 430], [250, 336], [108, 236]];
const pct = (value: number, of: number) => `${((value / of) * 100).toFixed(2)}%`;
const place = (i: number) => ({
  '--x': pct(WIDE_AT[i][0], 1158), '--y': `${WIDE_AT[i][1]}px`,
  '--nx': pct(NARROW_AT[i][0], 356), '--ny': `${NARROW_AT[i][1]}px`,
}) as CSSProperties;

const Hill = ({ at: [x, y, s] }: { at: number[] }) => <path transform={`translate(${x} ${y}) scale(${s})`} d="M0 26 L16 0 L24 13 L30 5 L44 26 M16 0 L13 10 L18 14" />;
const Tree = ({ at: [x, y] }: { at: number[] }) => <path transform={`translate(${x} ${y}) scale(1.15)`} d="M8 0 L15 14 H1 Z M8 14 V20" />;

const WIDE_ROAD = 'M96 392 C130 330 180 268 246 262 S330 390 392 392 S470 220 548 212 S640 340 704 344 S780 206 842 196';

function WideDrawing() {
  return (
    <svg className="road__wide" viewBox="0 0 1158 520" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="road-fog"><stop offset="0" stopColor="#14100c" stopOpacity="0" /><stop offset="0.5" stopColor="#14100c" stopOpacity="0.92" /><stop offset="1" stopColor="#14100c" /></linearGradient>
        <linearGradient id="road-end" gradientUnits="userSpaceOnUse" x1="860" x2="1070" y1="0" y2="0"><stop offset="0" stopColor="#d9a86c" /><stop offset="1" stopColor="#d9a86c" stopOpacity="0" /></linearGradient>
      </defs>
      <path className="road__river" d="M322 0 C360 70 296 128 330 196 S300 330 318 392 S290 470 312 520" />
      <path className="road__river road__river--small" d="M596 520 C612 492 610 462 650 452 S740 470 790 462 S860 448 920 480" />
      <g className="road__hills">{[[94, 96, 1.5], [156, 118, 1.1], [196, 84, 1.3], [646, 92, 1.4], [712, 112, 1], [432, 60, 1.1]].map((at) => <Hill key={at.join()} at={at} />)}</g>
      <g className="road__trees">{[[160, 440], [184, 452], [206, 436], [228, 456], [470, 300], [492, 314], [450, 322], [514, 298], [474, 336], [560, 420], [540, 440], [796, 372], [820, 386], [776, 392]].map((at) => <Tree key={at.join()} at={at} />)}</g>
      <path className="road__way road__way--shade" d={WIDE_ROAD} />
      <path className="road__way" d={WIDE_ROAD} />
      <rect x="800" width="358" height="520" fill="url(#road-fog)" />
      <path className="road__ahead" stroke="url(#road-end)" d="M842 196 C900 186 930 128 1000 120 S1050 96 1076 70" />
    </svg>
  );
}

function NarrowDrawing() {
  return (
    <svg className="road__narrow" viewBox="0 0 356 810" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="road-fog-up" x1="0" x2="0" y1="1" y2="0"><stop offset="0" stopColor="#14100c" stopOpacity="0" /><stop offset="0.45" stopColor="#14100c" stopOpacity="0.92" /><stop offset="1" stopColor="#14100c" /></linearGradient>
      </defs>
      <path className="road__river" d="M0 500 C60 520 130 506 190 500 S300 452 356 462" />
      <g className="road__hills">{[[270, 226, 1.2], [24, 690, 1.3], [14, 330, 1]].map((at) => <Hill key={at.join()} at={at} />)}</g>
      <g className="road__trees">{[[320, 396], [302, 410], [326, 612], [306, 626], [26, 520], [44, 534], [60, 764], [82, 772]].map((at) => <Tree key={at.join()} at={at} />)}</g>
      <path className="road__way" d="M108 236 C190 236 250 262 250 336 C168 336 108 362 108 430 C190 430 250 456 250 524 C168 524 108 550 108 618 C190 618 250 644 250 712" />
      <rect width="356" height="230" fill="url(#road-fog-up)" />
      <path className="road__ahead" stroke="#d9a86c" opacity="0.6" d="M108 236 C108 180 170 160 210 120 S236 60 250 24" />
    </svg>
  );
}

/** children — блок рядом со списком месяца. */
export function RoadMap({ children }: { children: ReactNode }) {
  const [active, setActive] = useState(STOPS.length - 1);
  const list = useRef<HTMLDivElement>(null);

  const select = (i: number) => {
    setActive(i);
    // На телефоне список ниже карты: без прокрутки кажется, что нажатие не сработало.
    requestAnimationFrame(() => list.current?.scrollIntoView?.({ block: 'nearest' }));
  };

  return (
    <div className="road">
      <div className="road__field" role="group" aria-label="Месяцы на карте" data-theme="dark">
        <WideDrawing />
        <NarrowDrawing />
        {STOPS.map(({ id, name, point }, i) => (
          <button key={id} type="button" aria-pressed={i === active} style={place(i)} onClick={() => select(i)}>
            <span className="road__pin" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 12 12"><path d="M6 1l5 5-5 5-5-5z" fill="currentColor" /></svg></span>
            <span className="road__month">{name}</span>
            <span className="road__point">{point}</span>
          </button>
        ))}
        <p className="road__unknown">Дальше карта ещё не нарисована</p>
      </div>
      <div className="road__info">
        <div className="road__done" ref={list} aria-live="polite">
          {STOPS.map(({ id, name, year, items }, i) => (
            <section key={id} hidden={i !== active}>
              <h2>{name} <span>{year}</span></h2>
              <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>
            </section>
          ))}
        </div>
        {children}
      </div>
    </div>
  );
}
