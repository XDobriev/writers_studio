import { type ReactNode, useState } from 'react';
import { Link } from 'react-router-dom';
import { LANDING_CAST } from '../data/landingPlaces';
import { NOVEL } from '../data/sample';
import { SAMPLE_CHARACTERS } from '../data/sampleCharacters';
import { SAMPLE_CHAPTERS } from '../data/sampleChapters';
import { trackGoal } from '../lib/analytics';
import { countChars, countWords } from '../lib/textCount';
import { LandingBoard } from './LandingBoard';
import { LandingMap } from './LandingMap';
import { SectionLabel } from './LandingSectionLabel';
import { useMediaQuery } from '../lib/useResponsive';

// ─── Mock components ──────────────────────────────────────────────────────────

/** Главы учебной книги, у которых есть текст. */
const CHAPTERS = NOVEL.chapters.slice(0, 6);
const ORDINALS = ['первая', 'вторая', 'третья', 'четвёртая', 'пятая', 'шестая'];
/** Сначала открыта четвёртая, а рядом третья: в ней герои познакомились и договорились о дороге. */
const FIRST_OPEN = 4;

const paragraphs = (num: number) => [...SAMPLE_CHAPTERS[num - 1].content.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''));

/** Чем кончилась глава: последние абзацы, которые помещаются в боковую панель целиком. */
function ending(num: number): string[] {
  const all = paragraphs(num);
  let from = all.length - 1;
  for (let size = all[from].length; from > 0 && size + all[from - 1].length <= 220; from--) size += all[from - 1].length;
  return all.slice(from);
}

const STUDIO_VERSIONS = [
  { tag: 'v3', name: 'Переработал начало', when: '14 мин назад', current: true },
  { tag: 'v2', name: 'Короче диалог', when: '2 ч назад', current: false },
  { tag: 'v1', name: 'Черновик', when: 'вчера', current: false },
];

function MockStatusBar({ open }: { open: number }) {
  const { content } = SAMPLE_CHAPTERS[open - 1];
  return (
    <div className="lnd-mock-status">
      <span className="lnd-mock-status__ok">Сохранено</span>
      <span className="lnd-mock-status__wide">Слов: {countWords(content).toLocaleString('ru')}</span>
      <span className="lnd-mock-status__wide">Знаков: {countChars(content).toLocaleString('ru')}</span>
      <span className="lnd-mock-status__day">сегодня 312 из 1 000 слов</span>
    </div>
  );
}

type EditorMode = 'Студия' | 'Рукопись' | 'Заметки' | 'Фокус';
type RightTab = 'Заметки' | 'Версии' | 'Другая глава';

const MODE_COLUMNS: Record<EditorMode, string> = {
  'Студия':   '178px 1fr 236px',
  'Рукопись': '178px 1fr 0px',
  'Заметки':    '0px 1fr 236px',
  'Фокус':    '0px 1fr 0px',
};

function MockSidebar({ open, onOpen }: { open: number; onOpen: (num: number) => void }) {
  return (
    <div style={{ background: 'var(--bg-deep)', borderRight: '1px solid var(--border-soft)', display: 'flex', flexDirection: 'column', overflow: 'hidden', height: '100%' }}>
      <div style={{ padding: '12px 12px 10px', borderBottom: '1px solid var(--border-soft)', flexShrink: 0 }}>
        <div style={{ font: '400 var(--fs-meta) var(--font-mono)', letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-4)', marginBottom: 4 }}>Роман</div>
        <div style={{ font: '600 var(--fs-sm) var(--font-serif)', color: 'var(--ink)', lineHeight: 1.25, marginBottom: 8 }}>{NOVEL.title}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <div style={{ flex: 1, height: 2, borderRadius: 'var(--r-full)', background: 'var(--border-soft)', overflow: 'hidden' }}>
            <div style={{ width: '23%', height: '100%', background: 'var(--accent)', borderRadius: 'var(--r-full)' }} />
          </div>
          <span style={{ font: '400 var(--fs-meta) var(--font-mono)', color: 'var(--ink-4)' }}>23%</span>
        </div>
      </div>
      <div role="group" aria-label="Главы книги" style={{ flex: 1, padding: '6px 5px', overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: 1 }}>
        {CHAPTERS.map((c) => {
          const active = c.num === open;
          return (
            <button key={c.num} type="button" aria-pressed={active} onClick={() => onOpen(c.num)} className="lnd-mock-chapter">
              <span aria-hidden="true" style={{ font: '500 var(--fs-meta) var(--font-mono)', color: c.status === 'done' ? 'var(--ok)' : c.status === 'progress' ? 'var(--accent-2)' : 'var(--ink-4)', flexShrink: 0, width: 16, textAlign: 'center' }}>
                {c.status === 'done' ? '✓' : c.status === 'progress' ? '●' : '○'}
              </span>
              <span className="lnd-mock-chapter__title">{c.title}</span>
            </button>
          );
        })}
      </div>
      <div style={{ padding: '8px 10px', borderTop: '1px solid var(--border-soft)', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 7 }}>
        <div style={{ width: 22, height: 22, borderRadius: 'var(--r-full)', background: 'color-mix(in oklch, var(--accent-2) 22%, var(--surface-2))', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', font: '600 var(--fs-meta) var(--font-ui)', color: 'var(--ink)', letterSpacing: '0.02em' }}>АК</div>
        <div style={{ flex: 1, overflow: 'hidden' }}>
          <div style={{ font: '500 var(--fs-meta) var(--font-ui)', color: 'var(--ink-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Анна Корвин</div>
          <div style={{ font: '400 var(--fs-meta) var(--font-mono)', color: 'var(--accent)' }}>Pro</div>
        </div>
      </div>
    </div>
  );
}

function MockPaper({ open, wide }: { open: number; wide?: boolean }) {
  return (
    <div style={{ background: 'var(--bg)', display: 'flex', justifyContent: 'center', padding: wide ? '22px 10%' : '22px 18px 14px', overflow: 'hidden', height: '100%' }}>
      <div style={{ background: 'var(--paper)', width: '100%', maxWidth: wide ? 560 : 440, borderRadius: '2px 2px 0 0', padding: '26px 30px 20px', boxShadow: 'var(--shadow-pop)', overflow: 'hidden', flexShrink: 0 }}>
        <div style={{ font: '400 var(--fs-meta) var(--font-mono)', letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--paper-ink-2)', marginBottom: 6 }}>Глава {ORDINALS[open - 1]}</div>
        <div style={{ font: '700 20px var(--font-serif)', color: 'var(--paper-ink)', letterSpacing: '-0.01em', marginBottom: 18, lineHeight: 1.1 }}>{CHAPTERS[open - 1].title}</div>
        <div style={{ font: '400 var(--fs-sm)/1.85 var(--font-serif)', color: 'var(--paper-ink)', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {paragraphs(open).map((text, i) => <p key={i} style={{ margin: 0 }}>{text}</p>)}
        </div>
      </div>
    </div>
  );
}

function MockRightPanel({ activeTab, onTabChange, open, other, onOther }: {
  activeTab: RightTab; onTabChange: (t: RightTab) => void;
  open: number; other: number; onOther: (num: number) => void;
}) {
  const cast = LANDING_CAST[open].split(', ').map((name) => SAMPLE_CHARACTERS.find((c) => c.name.startsWith(name))!);
  return (
    <div style={{ background: 'var(--bg-deep)', borderLeft: '1px solid var(--border-soft)', display: 'flex', flexDirection: 'column', overflow: 'hidden', height: '100%' }}>

      {/* Tabs */}
      <div style={{ display: 'flex', borderBottom: '1px solid var(--border-soft)', flexShrink: 0 }}>
        {(['Заметки', 'Версии', 'Другая глава'] as RightTab[]).map(t => (
          <button
            key={t}
            type="button"
            aria-pressed={activeTab === t}
            onClick={() => onTabChange(t)}
            style={{ flex: '1 0 auto', minHeight: 44, padding: '0 4px', whiteSpace: 'nowrap', font: '500 var(--fs-meta) var(--font-ui)', color: activeTab === t ? 'var(--ink)' : 'var(--ink-3)', background: 'transparent', border: 'none', borderBottom: activeTab === t ? '2px solid var(--accent)' : '2px solid transparent', cursor: 'pointer', transition: 'color 150ms' }}
          >
            {t}
          </button>
        ))}
      </div>

      {activeTab === 'Заметки' ? (
        <>
          {/* Notes section */}
          <div style={{ padding: '9px 9px 8px', borderBottom: '1px solid var(--border-soft)', flexShrink: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 7 }}>
              <span style={{ font: '500 var(--fs-meta) var(--font-mono)', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-4)' }}>Заметки</span>
              <span style={{ font: '500 var(--fs-meta) var(--font-ui)', color: 'var(--ink-3)', lineHeight: 1 }}>+</span>
            </div>
            {open < 3 ? (
              <p style={{ margin: 0, font: '400 var(--fs-meta)/1.5 var(--font-ui)', color: 'var(--ink-3)' }}>К этой главе заметок нет.</p>
            ) : (
            <div style={{ background: 'color-mix(in oklch, var(--accent-2) 6%, var(--surface))', border: '1px solid color-mix(in oklch, var(--accent-2) 18%, var(--border-soft))', borderRadius: 'var(--r-1)', padding: '6px 8px' }}>
              <div style={{ font: '500 var(--fs-meta) var(--font-serif)', color: 'var(--ink)', marginBottom: 3 }}>Уговор с Лето</div>
              <div style={{ font: '400 var(--fs-meta)/1.5 var(--font-ui)', color: 'var(--ink-3)' }}>По пути не оглядываться. Кто нарушит первым?</div>
            </div>
            )}
          </div>

          {/* Characters section */}
          <div style={{ padding: '9px 9px', flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            <div style={{ font: '500 var(--fs-meta) var(--font-mono)', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-4)', marginBottom: 7 }}>Персонажи главы</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {cast.map((c, i) => (
                <div key={c.name} style={{ background: i === 0 ? 'color-mix(in oklch, var(--accent) 7%, var(--surface))' : 'transparent', border: `1px solid ${i === 0 ? 'color-mix(in oklch, var(--accent) 20%, var(--border-soft))' : 'var(--border-soft)'}`, borderRadius: 'var(--r-1)', padding: '5px 7px' }}>
                  <div style={{ font: '500 var(--fs-meta) var(--font-serif)', color: 'var(--ink)', marginBottom: 2 }}>{c.name}</div>
                  <div style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-3)' }}>{i === 0 ? 'Главный герой · POV' : 'Второй план'}</div>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : activeTab === 'Другая глава' ? (
        <div style={{ padding: '10px 9px', flex: 1, overflow: 'hidden' }}>
          <select className="rp-chapter-select lnd-mock-other" aria-label="Какую главу показать рядом" value={other} onChange={(e) => onOther(Number(e.target.value))}>
            {CHAPTERS.filter((c) => c.num !== open).map((c) => <option key={c.num} value={c.num}>{c.num} · {c.title}</option>)}
          </select>
          <div style={{ font: '400 var(--fs-meta)/1.7 var(--font-serif)', color: 'var(--ink-2)', display: 'grid', gap: 8 }}>
            {ending(other).map((text, i) => <p key={i} style={{ margin: 0 }}>{text}</p>)}
          </div>
        </div>
      ) : (
        /* Versions tab */
        <div style={{ padding: '10px 9px', flex: 1, overflow: 'hidden' }}>
          <div style={{ font: '500 var(--fs-meta) var(--font-mono)', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-4)', marginBottom: 8 }}>Версии главы</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {STUDIO_VERSIONS.map(v => (
              <div key={v.tag} style={{ background: v.current ? 'var(--surface)' : 'transparent', border: v.current ? '1px solid var(--border-soft)' : '1px solid transparent', borderRadius: 'var(--r-1)', padding: '5px 7px', display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                <span style={{ font: '500 var(--fs-meta) var(--font-mono)', color: 'var(--accent)', flexShrink: 0, paddingTop: 1 }}>{v.tag}</span>
                <div style={{ flex: 1, overflow: 'hidden' }}>
                  <div style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v.name}</div>
                  <div style={{ font: '400 var(--fs-meta) var(--font-mono)', color: 'var(--ink-4)', marginTop: 1 }}>{v.when}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function MockStudioFull() {
  const [mode, setMode] = useState<EditorMode>('Студия');
  const [rightTab, setRightTab] = useState<RightTab>('Другая глава');
  const [open, setOpen] = useState(FIRST_OPEN);
  const [wanted, setWanted] = useState<number | null>(null);
  // Как в студии (OtherChapterPanel): без выбора рядом стоит предыдущая глава.
  const other = wanted !== null && wanted !== open ? wanted : open > 1 ? open - 1 : 2;
  const isNarrow = useMediaQuery('(max-width: 639px)');

  const showSidebar = mode === 'Студия' || mode === 'Рукопись';
  const showRight   = mode === 'Студия' || mode === 'Заметки';

  const panel = <MockRightPanel activeTab={rightTab} onTabChange={setRightTab} open={open} other={other} onOther={setWanted} />;

  return (
    <BrowserMock mockHeight={500}>
      <div data-theme="dark" style={{ display: 'flex', flexDirection: 'column', height: '100%', background: 'var(--bg)' }}>

        {/* Mode tabs */}
        <div role="group" aria-label="Режим редактора" style={{ height: 52, background: 'var(--bg-deep)', borderBottom: '1px solid var(--border-soft)', display: 'flex', alignItems: 'center', padding: '0 10px', gap: 2, flexShrink: 0, overflowX: 'auto' }}>
          {(['Студия', 'Рукопись', 'Заметки', 'Фокус'] as EditorMode[]).map(m => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
                style={{ height: 44, padding: '0 12px', borderRadius: 'var(--r-2)', display: 'flex', alignItems: 'center', gap: 5, font: '500 var(--fs-sm) var(--font-ui)', color: mode === m ? 'var(--ink)' : 'var(--ink-3)', background: mode === m ? 'var(--surface)' : 'transparent', border: mode === m ? '1px solid var(--border-soft)' : '1px solid transparent', cursor: 'pointer', transition: 'background var(--dur-hover), color var(--dur-hover), border-color var(--dur-hover)', flexShrink: 0 }}
            >
              {mode === m && <span style={{ width: 5, height: 5, borderRadius: 'var(--r-full)', background: 'var(--accent)', display: 'inline-block' }} />}
              {m}
            </button>
          ))}
        </div>

        {/* Layout */}
        <div style={{ flex: 1, display: 'grid', gridTemplateColumns: isNarrow ? 'minmax(0, 1fr)' : MODE_COLUMNS[mode], gridTemplateRows: isNarrow ? `${showSidebar ? 'auto ' : ''}minmax(0, 1fr)${showRight ? ' 278px' : ''}` : undefined, minHeight: 0, position: 'relative', overflow: 'hidden' }}>
          {isNarrow ? (
            <>
              {/* Рядом на телефоне не помещаются: список глав, лист и панель стоят друг под другом. */}
              {showSidebar && (
                <div className="lnd-mock-pick">
                  <select className="rp-chapter-select" aria-label="Какую главу открыть" value={open} onChange={(e) => setOpen(Number(e.target.value))}>
                    {CHAPTERS.map((c) => <option key={c.num} value={c.num}>{c.num} · {c.title}</option>)}
                  </select>
                </div>
              )}
              <MockPaper open={open} />
              {showRight && <div style={{ minHeight: 0, borderTop: '1px solid var(--border-soft)' }}>{panel}</div>}
            </>
          ) : (
            <>
              {showSidebar ? <MockSidebar open={open} onOpen={setOpen} /> : <div />}
              <MockPaper open={open} wide={mode === 'Фокус'} />
              {showRight ? panel : <div />}
            </>
          )}
        </div>

        {/* Status bar */}
        <MockStatusBar open={open} />
      </div>
    </BrowserMock>
  );
}

// ─── Layout helpers ───────────────────────────────────────────────────────────

function BrowserMock({ children, mockHeight = 380 }: { children: ReactNode; mockHeight?: number }) {
  return (
    <div data-theme="dark">
    <div style={{ borderRadius: 'var(--r-3)', overflow: 'hidden', background: 'var(--bg-deep)', border: '1px solid var(--border)', boxShadow: 'var(--lnd-shadow)' }}>
      <div style={{ height: 32, background: 'oklch(0.20 0.014 50)', display: 'flex', alignItems: 'center', padding: '0 12px', gap: 6, borderBottom: '1px solid var(--border-soft)' }}>
        <span style={{ width: 11, height: 11, borderRadius: 'var(--r-full)', background: 'oklch(0.62 0.16 25)' }} />
        <span style={{ width: 11, height: 11, borderRadius: 'var(--r-full)', background: 'oklch(0.78 0.12 80)' }} />
        <span style={{ width: 11, height: 11, borderRadius: 'var(--r-full)', background: 'oklch(0.66 0.14 145)' }} />
        <span style={{ flex: 1, textAlign: 'center', font: '400 var(--fs-meta) var(--font-mono)', color: 'var(--ink-4)', letterSpacing: '0.06em' }}>avtorstudio.com</span>
      </div>
      <div className="lnd-mock-content" style={{ height: mockHeight, position: 'relative', overflow: 'hidden' }}>{children}</div>
    </div>
    </div>
  );
}

function FeatureRowFull({ headline, body, mock, note }: { headline: string; body: string; mock: ReactNode; note?: ReactNode }) {
  return (
    <div className="lnd-feat-row-full">
      <div style={{ marginBottom: 36, maxWidth: 700 }}>
        <h3 style={{ font: '600 clamp(24px,3vw,38px)/1.1 var(--font-serif)', letterSpacing: '-0.015em', marginBottom: 16, color: 'var(--ink)' }}>{headline}</h3>
        <p style={{ font: '400 var(--fs-lg)/1.65 var(--font-serif)', color: 'var(--ink-2)', maxWidth: 580 }}>{body}</p>
      </div>
      <div>{mock}</div>
      {note}
    </div>
  );
}

function FeatureRow({ headline, body, mock, reverse, noBrowserChrome, mockHeight, note }: {
  headline: string; body: string;
  mock: ReactNode; reverse?: boolean;
  noBrowserChrome?: boolean;
  mockHeight?: number;
  note?: ReactNode;
}) {
  return (
    <div className={`lnd-feat-row${reverse ? ' lnd-feat-row--rev' : ''}`}>
      <div>
        <h3 style={{ font: '600 clamp(24px,3vw,38px)/1.1 var(--font-serif)', letterSpacing: '-0.015em', marginBottom: 18, color: 'var(--ink)' }}>{headline}</h3>
        <p style={{ font: '400 var(--fs-lg)/1.65 var(--font-serif)', color: 'var(--ink-2)', maxWidth: 480 }}>{body}</p>
      </div>
      <div>
        {noBrowserChrome
          ? (
            <div data-theme="dark">
              <div style={{ borderRadius: 'var(--r-3)', overflow: 'hidden', border: '1px solid var(--border)', boxShadow: 'var(--lnd-shadow)', height: mockHeight ?? 380 }}>
                {mock}
              </div>
            </div>
          )
          : <BrowserMock mockHeight={mockHeight}>{mock}</BrowserMock>
        }
        {note}
      </div>
    </div>
  );
}

// ─── Section ──────────────────────────────────────────────────────────────────

export function LandingFeatures() {
  return (
    <section id="features" style={{ padding: 'clamp(36px,5vw,64px) clamp(20px,4vw,56px)', background: 'var(--bg)' }}>
      <div className="lnd-max">
        <SectionLabel title="Всё о книге рядом с текстом" />
        <FeatureRowFull
          headline="Откройте другую главу рядом"
          body="Вернитесь к сцене, где герои познакомились, и проверьте, о чём они договорились. А в режиме «Фокус» останется чистый лист."
          mock={<MockStudioFull />}
          note={<Link to="/demo" className="lnd-more-link" onClick={() => trackGoal('cta_demo_features')}>Попробовать редактор в демо</Link>}
        />
        <FeatureRow
          reverse
          headline="Переставляйте главы на доске"
          body="Погоня просится раньше разговора в трактире? Перетащите карточку, и порядок в книге изменится."
          mock={<LandingBoard />}
          mockHeight={450}
        />
        <FeatureRow
          headline="Кто это был и где это случилось"
          body="Нажмите на место, и карта покажет, в каких главах оно упоминается. Имя героя в тексте открывает его карточку, а встречу можно привязать к главе в хронологии."
          mock={<LandingMap />}
          note={<Link to="/demo?view=map" className="lnd-more-link" onClick={() => trackGoal('cta_demo_map')}>Открыть карту в демо</Link>}
          noBrowserChrome
          mockHeight={480}
        />
        <dl className="lnd-also">
          <div>
            <dt>Перенесите героев во второй том</dt>
            <dd>Вместе со связями, картой, заметками и хронологией. Первый том не изменится. Вторая книга доступна на Pro.</dd>
          </div>
          <div>
            <dt>Пишите без интернета</dt>
            <dd>Книга, которую вы уже открывали на этом устройстве, доступна и без сети. Правки отправятся, когда связь вернётся.</dd>
          </div>
          <div>
            <dt>Пишите вместе</dt>
            <dd>Пригласите до трёх соавторов по почте или ссылке.</dd>
          </div>
          <div>
            <dt>Видно, как растёт книга</dt>
            <dd>Слова по дням и сколько дней подряд вы пишете.</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
