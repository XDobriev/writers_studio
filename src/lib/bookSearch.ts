import { createDocument, getSchema } from '@tiptap/core';
import type { Node as PmNode, Schema } from '@tiptap/pm/model';
import type { EditorState } from '@tiptap/pm/state';
import { SearchQuery } from 'prosemirror-search';
import { editorSchemaExtensions } from './editorSchema';
import { searchPattern } from './searchPattern';
import { stripSoftHyphensFromHtml } from './softHyphens';

/** Совпадение в документе главы или сцены. */
export interface SearchHit {
  from: number;
  to: number;
  /** Фраза вокруг в пределах абзаца. */
  before: string;
  match: string;
  after: string;
}

/** То, по чему совпадение опознают в другом документе: текст мог измениться. */
export type HitTarget = Pick<SearchHit, 'before' | 'match' | 'after'> & { index: number };

const CONTEXT = 40;

export function searchQuery(query: string): SearchQuery | null {
  const source = searchPattern(query);
  return source === null ? null : new SearchQuery({ search: source, regexp: true });
}

let schema: Schema | undefined;

/** Тот же разбор, что при загрузке главы в редактор. */
export function htmlToDoc(html: string): PmNode {
  schema ??= getSchema(editorSchemaExtensions());
  return createDocument(stripSoftHyphensFromHtml(html), schema) as PmNode;
}

function contextBefore(text: string): string {
  if (text.length <= CONTEXT) return text;
  return `…${text.slice(-CONTEXT).replace(/^\S*\s/, '')}`;
}

function contextAfter(text: string): string {
  if (text.length <= CONTEXT) return text;
  return `${text.slice(0, CONTEXT).replace(/\s\S*$/, '')}…`;
}

/** Все совпадения по порядку текста — тем же обходом, каким их подсвечивает плагин. */
export function findHits(doc: PmNode, query: string): SearchHit[] {
  const search = searchQuery(query);
  if (!search) return [];
  const found: SearchHit[] = [];
  const state = { doc } as EditorState;
  for (let pos = 0; ;) {
    const next = search.findNext(state, pos);
    if (!next) return found;
    const $from = doc.resolve(next.from);
    found.push({
      from: next.from,
      to: next.to,
      before: contextBefore(doc.textBetween($from.start(), next.from, '', ' ')),
      match: doc.textBetween(next.from, next.to, '', ' '),
      after: contextAfter(doc.textBetween(next.to, $from.end(), '', ' ')),
    });
    pos = Math.max(next.to, pos + 1);
  }
}

function commonEnd(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

function commonStart(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/**
 * Номер совпадения, ближайшего к выбранному в списке: по фразе вокруг, при равенстве — по номеру.
 * −1 — этого фрагмента в тексте больше нет.
 */
export function resolveHit(hits: readonly SearchHit[], target: HitTarget): number {
  const before = target.before.replace(/^…/, '');
  const after = target.after.replace(/…$/, '');
  // Меньше половины фразы (но не больше восьми знаков) — это уже другое место.
  const enough = Math.min(8, Math.ceil((before.length + after.length) / 2));
  let best = -1;
  let bestScore = -1;
  hits.forEach((hit, i) => {
    const score = commonEnd(hit.before.replace(/^…/, ''), before) + commonStart(hit.after.replace(/…$/, ''), after);
    const closer = Math.abs(i - target.index) < Math.abs(best - target.index);
    if (score >= enough && (score > bestScore || (score === bestScore && closer))) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}
