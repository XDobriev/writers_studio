// Адреса /demo. По ним приходят из статей и постов, поэтому имена в них понятные и постоянные:
// переименовать можно только с сохранением старого. Таблица готовых ссылок — marketing/metrics/tracking.md.
import {
  DEMO_ARTICLES, DEMO_BOOK_ID, DEMO_CHAPTERS, DEMO_CHARACTERS, DEMO_LOCATIONS, DEMO_RELATIONSHIPS,
} from './demoBook';
import { NOVEL } from '../data/sample';
import { SAMPLE_ARTICLES } from '../data/sampleWorld';

/** Разделы, открытые в демо. */
export type DemoSection = 'editor' | 'characters' | 'map' | 'timeline' | 'encyclopedia' | 'structure';
export type DemoCharTab = 'info' | 'relationships';

export interface DemoTarget {
  view: DemoSection;
  /** Редактор: какая глава открыта; нет — первая. */
  chapterId?: string;
  /** Герой и вкладка его карточки. */
  charId?: string;
  tab?: DemoCharTab;
  /** Связь, история которой открыта. */
  relationId?: string | null;
  /** Момент истории: глава, 'baseline' или пусто — конец книги. */
  at?: string;
  locId?: string | null;
  articleId?: string | null;
}

const VIEWS: readonly DemoSection[] = ['editor', 'characters', 'map', 'timeline', 'encyclopedia', 'structure'];

const HEROES: Record<string, string> = { iney: 'Иней Ворон', sten: 'Стен Кальм', leto: 'Лето Маркис' };
const PLACES: Record<string, string> = {
  tereya: 'Терея', korna: 'Корна', solva: 'Сольва', 'seraya-tsaplya': 'Серая Цапля', 'les-tikhoy': 'Лес Тихой',
};
const ARTICLES: Record<string, string> = Object.fromEntries(SAMPLE_ARTICLES.map((a) => [a.slug, a.title]));
const ARTICLE_ROWS = DEMO_ARTICLES.map((a) => ({ id: a.id, name: a.title }));

interface Named { id: string; name: string }
/** Id по имени из адреса; прежние ссылки несли сам id. Незнакомое значение — undefined. */
const byName = (names: Record<string, string>, rows: Named[], value: string | null) =>
  value ? rows.find((r) => r.id === value || r.name === names[value])?.id : undefined;
const nameFor = (names: Record<string, string>, rows: Named[], id: string | null | undefined) => {
  const name = rows.find((r) => r.id === id)?.name;
  return Object.keys(names).find((key) => names[key] === name);
};

const partnerOf = (relationId: string | null | undefined, charId: string | undefined) => {
  const rel = DEMO_RELATIONSHIPS.find((r) => r.id === relationId);
  if (!rel) return undefined;
  return rel.char_a_id === charId ? rel.char_b_id : rel.char_a_id;
};

/** Учебная глава — номером, добавленная посетителем — своим id: после перезагрузки её всё равно нет. Прочее — не глава. */
const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;
function chapterParam(id: string): string {
  const i = DEMO_CHAPTERS.findIndex((c) => c.id === id);
  return i < 0 ? id : String(NOVEL.chapters[i].num);
}
const chapterId = (value: string | null): string | undefined => {
  if (!value) return undefined;
  const i = NOVEL.chapters.findIndex((c) => String(c.num) === value);
  if (i >= 0) return DEMO_CHAPTERS[i].id;
  return UUID.test(value) || DEMO_CHAPTERS.some((c) => c.id === value) ? value : undefined;
};

/** Что открыть по адресу. Незнакомый раздел — обычный редактор, незнакомый герой или место — раздел без них. */
export function readDemoTarget(params: URLSearchParams): DemoTarget {
  const view = VIEWS.find((v) => v === params.get('view')) ?? 'editor';
  if (view === 'editor') return { view, chapterId: chapterId(params.get('chapter')) };
  if (view === 'map') return { view, locId: byName(PLACES, DEMO_LOCATIONS, params.get('loc')) ?? null };
  if (view === 'encyclopedia') return { view, articleId: byName(ARTICLES, ARTICLE_ROWS, params.get('article')) ?? null };
  if (view !== 'characters') return { view };
  const pairId = byName(HEROES, DEMO_CHARACTERS, params.get('pair'));
  const charId = byName(HEROES, DEMO_CHARACTERS, params.get('char')) ?? DEMO_CHARACTERS.find((c) => c.id !== pairId)!.id;
  const relationId = DEMO_RELATIONSHIPS.find((r) =>
    pairId && [r.char_a_id, r.char_b_id].includes(charId) && [r.char_a_id, r.char_b_id].includes(pairId))?.id ?? null;
  const at = params.get('at');
  return {
    view,
    charId,
    tab: params.get('tab') === 'relationships' || relationId ? 'relationships' : 'info',
    relationId,
    at: at === 'baseline' ? at : DEMO_CHAPTERS.find((c) => c.id === chapterId(at))?.id ?? '',
  };
}

const OWN_PARAMS = ['view', 'chapter', 'char', 'tab', 'pair', 'at', 'loc', 'article'];

/** Адрес для `target`. Метки рекламы из прежнего адреса остаются. */
export function writeDemoTarget(current: URLSearchParams, target: DemoTarget): URLSearchParams {
  const next = new URLSearchParams(current);
  for (const name of OWN_PARAMS) next.delete(name);
  const put = (name: string, value: string | undefined | null) => { if (value) next.set(name, value); };
  if (target.view !== 'editor') next.set('view', target.view);
  switch (target.view) {
    case 'editor':
      if (target.chapterId && target.chapterId !== DEMO_CHAPTERS[0].id) next.set('chapter', chapterParam(target.chapterId));
      break;
    case 'characters': {
      put('char', nameFor(HEROES, DEMO_CHARACTERS, target.charId));
      if (target.tab === 'relationships') {
        next.set('tab', 'relationships');
        put('pair', nameFor(HEROES, DEMO_CHARACTERS, partnerOf(target.relationId, target.charId)));
      }
      put('at', target.at && (target.at === 'baseline' ? target.at : chapterParam(target.at)));
      break;
    }
    case 'map':
      put('loc', nameFor(PLACES, DEMO_LOCATIONS, target.locId));
      break;
    case 'encyclopedia':
      put('article', nameFor(ARTICLES, ARTICLE_ROWS, target.articleId));
      break;
  }
  return next;
}

/** Ссылка настоящей книги (`/books/<id>/…`) → раздел демо; null — раздел закрыт или ссылка не про книгу. */
export function demoTargetFromBookLink(href: string): DemoTarget | null {
  const url = new URL(href, 'https://demo.local');
  const q = url.searchParams;
  switch (url.pathname.replace(/\/$/, '').replace(`/books/${DEMO_BOOK_ID}/`, '')) {
    case 'editor':
      return { view: 'editor', chapterId: q.get('chapter') ?? undefined };
    case 'characters':
      return {
        view: 'characters',
        charId: q.get('char') ?? q.get('character') ?? undefined,
        tab: q.get('view') === 'relationships' ? 'relationships' : 'info',
        relationId: q.get('relation'),
        at: q.get('at') ?? q.get('chapter') ?? '',
      };
    case 'map':
      return { view: 'map', locId: q.get('loc') };
    case 'timeline':
      return { view: 'timeline' };
    case 'encyclopedia':
      return { view: 'encyclopedia', articleId: q.get('article') };
    case 'outline':
    case 'corkboard':
      return { view: 'structure' };
    default:
      return null;
  }
}
