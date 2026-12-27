import { createContext } from 'react';
import type { Node as PmNode } from '@tiptap/pm/model';
import { buildCharacterMatchers, characterRegExp, type MatchSource } from './characterMatching';
import { articleWordForms } from './nameForms';
import type { ChapterRef, ChapterText } from './locationMentions';
import { findArticleByTitle, type Article } from './encyclopedia';

/**
 * Статьи книги для подсветки в тексте главы. Контекстом, как места карты (placeMentions.ts):
 * пустой список (по умолчанию, демо) — подсветки статей нет.
 */
export const ArticleMentionsContext = createContext<Article[]>([]);

/** Где на экране выделенный текст. */
export interface TextAnchor { left: number; top: number; bottom: number }
export type AddArticle = (title: string, anchor: TextAnchor) => void;

/** Новая статья из выделенного текста; null (по умолчанию, демо, читатель) — кнопки в панели нет. */
export const AddArticleContext = createContext<AddArticle | null>(null);

const SELECTION_MAX = 80;
const EDGES = '[\\s.,;:!?…«»„“”"\'‘’—–-]+';
const EDGES_RE = new RegExp(`^${EDGES}|${EDGES}$`, 'g');

/** Название статьи из выделенного в главе; null — выделено не название (пусто, длинно, два абзаца). */
export function articleTitleFromSelection(doc: PmNode, from: number, to: number): string | null {
  if (!doc.resolve(from).sameParent(doc.resolve(to))) return null;
  const title = doc.textBetween(from, to, ' ', ' ').replace(/\u00AD/g, '').replace(/\s+/g, ' ').replace(EDGES_RE, '');
  if (!title || title.length > SELECTION_MAX) return null;
  return title.charAt(0).toUpperCase() + title.slice(1);
}

// «Папка» → «папка» находит слово в любом регистре; «НИИ» не трогаем: заглавные буквы — его написание.
const lowerFirst = (title: string) =>
  /^\p{Lu}\p{Ll}/u.test(title) ? title.charAt(0).toLowerCase() + title.slice(1) : title;

const cache = new WeakMap<Article[], MatchSource[]>();

/**
 * Статьи ищутся правилами героев (characterMatching.ts), но название — нарицательное слово:
 * не режется на части и склоняется по своим правилам, вместе с короткими словами.
 */
export function articleMatchSources(articles: Article[]): MatchSource[] {
  const cached = cache.get(articles);
  if (cached) return cached;
  const sources = articles.flatMap((a) => {
    const names = [a.title, ...a.aliases].map((s) => s.trim()).filter(Boolean);
    if (names.length === 0) return [];
    return [{
      id: a.id,
      name: '',
      aliases: a.match_lowercase ? names.map(lowerFirst) : names,
      wordForms: articleWordForms,
      common: true,
    }];
  });
  cache.set(articles, sources);
  return sources;
}

export interface ArticleQuote extends ChapterRef {
  before: string;
  match: string;
  after: string;
}

const QUOTE_MAX = 160;
const BEFORE_MAX = 60;

function quoteAt(text: string, from: number, to: number): Pick<ArticleQuote, 'before' | 'match' | 'after'> {
  const head = text.slice(0, from);
  const starts = [...head.matchAll(/\n|[.!?…]+["»”)]*\s+/g)];
  const last = starts.at(-1);
  let before = head.slice(last ? last.index + last[0].length : 0).trimStart();
  const tail = text.slice(to);
  const end = /\n|[.!?…]+["»”)]*(?=\s|$)/.exec(tail);
  let after = end ? tail.slice(0, end.index + (end[0] === '\n' ? 0 : end[0].length)) : tail;
  const match = text.slice(from, to);

  if (before.length + match.length + after.length > QUOTE_MAX) {
    if (before.length > BEFORE_MAX) before = `…${before.slice(-(BEFORE_MAX - 1)).replace(/^\S*\s+/, '')}`;
    const room = Math.max(QUOTE_MAX - before.length - match.length, 1);
    if (after.length > room) after = `${after.slice(0, room - 1).replace(/\s+\S*$/, '').replace(/[.,;:]+$/, '')}…`;
  }
  return { before, match, after };
}

/** Главы, где встречается статья, по порядку книги; у каждой — фраза с первым упоминанием. */
export function articleQuotes(chapters: ChapterText[], article: Article): ArticleQuote[] {
  const sources = articleMatchSources([article]);
  const body = sources.length ? buildCharacterMatchers(sources).get(article.id)?.body : null;
  if (!body) return [];
  const pattern = characterRegExp(body);
  return [...chapters]
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
    .flatMap(({ id, title, position, text }) => {
      const found = pattern.exec(text);
      return found ? [{ id, title, position, ...quoteAt(text, found.index, found.index + found[0].length) }] : [];
    });
}

/** Статья, о которой выделенные слова: её название или другое имя в любой форме, целиком. */
export function findMentionedArticle(articles: Article[], phrase: string): Article | undefined {
  const exact = findArticleByTitle(articles, phrase);
  if (exact) return exact;
  const matchers = buildCharacterMatchers(articleMatchSources(articles));
  return articles.find((a) => {
    const body = matchers.get(a.id)?.body;
    return !!body && characterRegExp(body).exec(phrase)?.[0] === phrase;
  });
}
