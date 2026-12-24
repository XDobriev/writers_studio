// Правая половина анкеты: герой в сцене рукописи и его карточка, которая растёт с ответами.
import { useEffect, useRef, type ReactNode } from 'react';
import { CHARACTER_QUESTIONS, EXAMPLE_AGE, EXAMPLE_NAME } from '../data/characterQuestions';
import { buildCharacterMatchers, characterRegExp } from '../lib/characterMatching';
import { ROLE_LABELS } from '../lib/characterRoles';
import { EMPTY_SHEET, heroInitials, isStarted, replyLine, type HeroField, type HeroSheet } from '../lib/characterSheet';
import { displayQuote } from '../lib/displayQuote';

/** Пока своего героя нет, справа Иней Ворон из учебной книги. */
const EXAMPLE: HeroSheet = {
  ...EMPTY_SHEET, name: EXAMPLE_NAME, age: EXAMPLE_AGE,
  ...Object.fromEntries(CHARACTER_QUESTIONS.map((q) => [q.id, q.example])),
};

interface Props {
  sheet: HeroSheet;
  full: boolean;
  /** Поле, которое сейчас заполняют. */
  active: HeroField | null;
}

export function HeroCard({ sheet, full, active }: Props) {
  const list = useRef<HTMLDListElement>(null);
  const started = isStarted(sheet);
  const hero = started ? sheet : EXAMPLE;
  const editing = started ? active : null;
  const rows = CHARACTER_QUESTIONS.filter((q) =>
    q.id !== 'quote' && (full || q.short) && (hero[q.id].trim() || q.id === editing));

  // Строка, которую сейчас пишут, видна, даже когда карточка прокручивается.
  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>('.on');
    if (list.current && row) list.current.scrollTop = row.offsetTop + row.offsetHeight - list.current.clientHeight + 6;
  }, [hero, editing, full]);

  return (
    <div className="hq__card">
      <div className="hq__cardhead">
        <span className="asheet__avatar" aria-hidden="true">{heroInitials(hero.name)}</span>
        <span>
          <b>{hero.name.trim() || 'Без имени'}</b>
          <small>{ROLE_LABELS[hero.role]}{hero.age && `, возраст ${hero.age}`}</small>
        </span>
      </div>
      {rows.length > 0 && (
        <dl ref={list}>
          {rows.map((q) => (
            <div key={q.id} className={q.id === editing ? 'on' : undefined}>
              <dt>{q.label}</dt><dd>{hero[q.id].trim() || '…'}</dd>
            </div>
          ))}
        </dl>
      )}
      {hero.quote.trim() && <p className={editing === 'quote' ? 'hq__quote on' : 'hq__quote'}>{displayQuote(hero.quote)}</p>}
    </div>
  );
}

const mark = (name: string, key?: number) => <span key={key} className="asheet__name">{name}</span>;

/** Настоящее время и именительный падеж: подходит герою любого рода с любым именем. */
export function HeroScene(props: Props) {
  const hero = isStarted(props.sheet) ? props.sheet : EXAMPLE;
  const reply = replyLine(hero.quote);
  const name = hero.name.trim();
  return (
    <>
      <p className="no-indent">Стук раздаётся ближе к полуночи.</p>
      <p>— Откройте! Мы знаем, что вы здесь.</p>
      <p>В комнате гаснет лампа.</p>
      <p>{reply ? `— ${reply} — доносится из темноты.` : 'Из темноты никто не отвечает.'}</p>
      <p>Засов скользит в сторону. На пороге {name ? mark(name) : <span className="hq__blank">имя героя</span>}.</p>
      <HeroCard {...props} />
    </>
  );
}

/** Отрывок автора с его героем: те же правила поиска имени, что в студии. */
export function findHero(text: string, name: string): { count: number; paragraphs: ReactNode[][] } {
  const body = name.trim() ? buildCharacterMatchers([{ id: 'hero', name: name.trim() }]).get('hero')?.body : null;
  let count = 0;
  const paragraphs = text.split(/\n+/).filter((p) => p.trim()).map((paragraph) => {
    if (!body) return [paragraph];
    const parts: ReactNode[] = [];
    let at = 0;
    for (const match of paragraph.matchAll(characterRegExp(body, 'gu'))) {
      parts.push(paragraph.slice(at, match.index), mark(match[0], match.index));
      at = match.index + match[0].length;
      count += 1;
    }
    return [...parts, paragraph.slice(at)];
  });
  return { count, paragraphs };
}
