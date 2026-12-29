// История изменений: крупные новинки с примерами из студии, остальное короткими строками.
// Записи добавляются в src/data/releases.ts.
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { NewsTabs } from '../components/NewsTabs';
import { PublicPage } from '../components/PublicPage';
import { ReleaseExample } from '../components/ReleaseExamples';
import { useAuth } from '../lib/auth';
import { releaseMonths, shortDate, type ExampleId, type Release, type ReleaseMonth } from '../data/releases';
import { usePageMeta } from '../lib/usePageMeta';
import { breadcrumbJsonLd, useJsonLd } from '../lib/useJsonLd';
import '../styles/releases.css';

const MONTHS = releaseMonths();
const MANY_YEARS = new Set(MONTHS.map((m) => m.year)).size > 1;
const monthLabel = ({ name, year }: ReleaseMonth) => (MANY_YEARS ? `${name} ${year}` : name);

/** Примеры во всю ширину; остальные стоят по два в ряд. */
const WIDE: readonly ExampleId[] = ['encyclopedia', 'tools'];

/** Сколько коротких записей месяца видно сразу. */
const ROWS_SHOWN = 6;

/** Сначала главное за месяц, потом примеры по два в ряд, потом широкие. */
function features(releases: Release[]) {
  const rank = (r: Release) => (r.point ? 0 : WIDE.includes(r.example!) ? 2 : 1);
  return releases.filter((r) => r.example && r.example !== 'tools').sort((a, b) => rank(a) - rank(b));
}

const When = ({ date }: { date: string }) => <time className="news__date" dateTime={date}>{shortDate(date)}</time>;

function Feature({ release }: { release: Release }) {
  const { title, text, link, date, example } = release;
  return (
    <article className={WIDE.includes(example!) ? 'news__feature news__feature--wide' : 'news__feature'}>
      <ReleaseExample id={example!} />
      <div>
        <div className="news__head"><h3>{title}</h3><When date={date} /></div>
        <p>{text}</p>
        {link && <Link to={link.to} className="news__more">{link.label ?? title}</Link>}
      </div>
    </article>
  );
}

function Rows({ releases }: { releases: Release[] }) {
  return (
    <ul className="news__list">
      {releases.map(({ title, text, link, date }) => (
        <li key={title}>
          <When date={date} />
          <p>{link ? <Link to={link.to}>{title}</Link> : <strong>{title}</strong>}.{text && <> {text}</>}</p>
        </li>
      ))}
    </ul>
  );
}

function Tools({ tools }: { tools: Release[] }) {
  return (
    <article className="news__feature news__feature--wide">
      <ReleaseExample id="tools" />
      <div>
        <div className="news__head"><h3>Инструменты без регистрации</h3></div>
        <p>Рукопись открывается в браузере и не уходит с вашего устройства.</p>
        <Rows releases={tools} />
      </div>
    </article>
  );
}

function Month({ month }: { month: ReleaseMonth }) {
  const big = features(month.releases);
  const tools = month.releases.filter((r) => r.example === 'tools');
  const small = month.releases.filter((r) => !r.example);
  // Одну-две записи прятать незачем: раскрытие займёт столько же места.
  const shown = small.length > ROWS_SHOWN + 2 ? ROWS_SHOWN : small.length;
  const hasBig = big.length + tools.length > 0;
  return (
    <section id={`m${month.id}`} className="news__month">
      <h2>{monthLabel(month)}</h2>
      <div className="news__body">
        {hasBig && (
          <div className="news__features">
            {big.map((r) => <Feature key={r.title} release={r} />)}
            {tools.length > 0 && <Tools tools={tools} />}
          </div>
        )}
        {small.length > 0 && (
          <div>
            {hasBig && <h3 className="news__rest">Ещё в {month.inName}</h3>}
            <Rows releases={small.slice(0, shown)} />
            {shown < small.length && (
              <details>
                <summary>Остальные изменения: {small.length - shown}<Icon name="chevd" size={16} /></summary>
                <Rows releases={small.slice(shown)} />
              </details>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export default function Changelog() {
  const { session } = useAuth();
  usePageMeta({
    title: 'История изменений — Авторская студия',
    description: 'Что появилось в Авторской студии: новые разделы, бесплатные инструменты и исправления по месяцам.',
    path: '/changelog',
  });
  useJsonLd('breadcrumb', breadcrumbJsonLd('История изменений', '/changelog'));
  return (
    <PublicPage
      path="/changelog"
      demo
      title="История изменений"
      lead="Что появилось в студии: новые разделы, бесплатные инструменты и мелкие правки."
    >
      <NewsTabs current="/changelog" />
      <nav className="news-months" aria-label="Месяцы">
        {MONTHS.map((m) => <a key={m.id} href={`#m${m.id}`}>{monthLabel(m)}</a>)}
      </nav>
      {MONTHS.map((m) => <Month key={m.id} month={m} />)}
      <div className="news__end">
        {session ? <Link to="/books" className="btn btn--primary">К полке</Link> : (
          <>
            <Link to="/demo" className="btn btn--primary">Попробовать демо без регистрации</Link>
            <Link to="/login?tab=signup" className="btn">Начать писать бесплатно</Link>
          </>
        )}
      </div>
    </PublicPage>
  );
}
