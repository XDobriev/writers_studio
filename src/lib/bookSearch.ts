import { createDocument, getSchema } from '@tiptap/core';
import { DOMSerializer, type Node as PmNode, type Schema } from '@tiptap/pm/model';
import type { EditorState } from '@tiptap/pm/state';
import { Transform } from '@tiptap/pm/transform';
import { SearchQuery } from 'prosemirror-search';
import { editorSchemaExtensions } from './editorSchema';
import { keepSpaces } from './keepSpaces';
import { searchPattern } from './searchPattern';
import { stripSoftHyphensFromHtml } from './softHyphens';

/** Совпадение в документе главы, сцены или события хронологии. */
export interface SearchHit {
  from: number;
  to: number;
  /** Фраза вокруг в пределах абзаца. */
  before: string;
  match: string;
  after: string;
  /** Поле события хронологии (для глав и сцен не задано). */
  field?: 'title' | 'description';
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
  return `${text.slice(0, CONTEXT).replace(/\s\S*$/, '').replace(/[.,;:]+$/, '')}…`;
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

/**
 * Заменяет выбранные совпадения в документе, сохраняя разметку и пробелы (`keepSpaces`).
 * Позиции идут с конца, чтобы ранние сдвиги не ломали следующие.
 */
export function replaceHitsInDoc(doc: PmNode, hits: readonly SearchHit[], replacement: string): string {
  const ordered = [...hits].filter((h) => h.to > h.from).sort((a, b) => b.from - a.from);
  const tr = new Transform(doc);
  for (const hit of ordered) {
    if (replacement) {
      const marks = doc.resolve(Math.min(hit.from + 1, hit.to)).marks();
      tr.replaceWith(hit.from, hit.to, doc.type.schema.text(replacement, marks));
    } else {
      tr.delete(hit.from, hit.to);
    }
  }
  const container = document.createElement('div');
  container.appendChild(DOMSerializer.fromSchema(doc.type.schema).serializeFragment(tr.doc.content));
  return keepSpaces(stripSoftHyphensFromHtml(container.innerHTML));
}

/** Совпадения в обычном тексте (хронология) по тому же правилу, что в главах. */
export function findPlainHits(text: string, query: string, field?: 'title' | 'description'): SearchHit[] {
  const source = searchPattern(query);
  if (!source || !text) return [];
  const re = new RegExp(source, 'giu');
  const found: SearchHit[] = [];
  for (const m of text.matchAll(re)) {
    const from = m.index ?? 0;
    const match = m[0];
    if (!match) continue;
    const to = from + match.length;
    const lineStart = text.lastIndexOf('\n', from - 1) + 1;
    const nl = text.indexOf('\n', to);
    const lineEnd = nl === -1 ? text.length : nl;
    found.push({
      from,
      to,
      before: contextBefore(text.slice(lineStart, from)),
      match,
      after: contextAfter(text.slice(to, lineEnd)),
      ...(field ? { field } : null),
    });
  }
  return found;
}

export function replacePlainHits(text: string, hits: readonly SearchHit[], replacement: string): string {
  const ordered = [...hits].filter((h) => h.to > h.from).sort((a, b) => b.from - a.from);
  let out = text;
  for (const hit of ordered) {
    out = out.slice(0, hit.from) + replacement + out.slice(hit.to);
  }
  return out;
}

/**
 * Исходная пара «найти → заменить» после переименования героя:
 * если сменилось только имя при общей фамилии («Иней Ворон» → «Рута Ворон»),
 * берём различающуюся часть («Иней» → «Рута»), чтобы захватить и короткие упоминания.
 */
export function renameSearchPair(oldName: string, newName: string): { query: string; replace: string } {
  const oldTrim = oldName.trim();
  const newTrim = newName.trim();
  const a = oldTrim.split(/\s+/).filter(Boolean);
  const b = newTrim.split(/\s+/).filter(Boolean);
  let start = 0;
  while (start < a.length && start < b.length && a[start].toLowerCase() === b[start].toLowerCase()) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1].toLowerCase() === b[endB - 1].toLowerCase()) {
    endA--;
    endB--;
  }
  const q = a.slice(start, endA).join(' ');
  const r = b.slice(start, endB).join(' ');
  if ([...q].length >= 2 && r.length > 0) return { query: q, replace: r };
  return { query: oldTrim, replace: newTrim };
}
