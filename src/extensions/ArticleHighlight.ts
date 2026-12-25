import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { DecorationSet, Decoration } from '@tiptap/pm/view';
import type { Node as PmNode } from '@tiptap/pm/model';
import type { Article } from '../lib/encyclopedia';
import { articleMatchSources } from '../lib/articleMentions';
import { findCharacterMatches } from './CharacterHighlight';
import type { ExclusionRange } from './Hyphenation';

export const ARTICLE_HIGHLIGHT_KEY = new PluginKey<DecorationSet>('articleHighlight');

export interface ArticleHighlightOptions {
  getArticles: () => Article[];
  /** Занятое героями и местами карты: статья с тем же словом уступает. */
  getTaken: (doc: PmNode) => ExclusionRange[];
  getEnabled: () => boolean;
}

/** Диапазоны упоминаний статей: подсветка и защита слов от мягких переносов берут их отсюда. */
export function findArticleMatches(doc: PmNode, articles: Article[]) {
  return articles.length ? findCharacterMatches(doc, articleMatchSources(articles)) : [];
}

/**
 * Упоминания статей энциклопедии. Первое в главе — `.enc-mention-first` (тонкое подчёркивание),
 * остальные — `.enc-mention` (подчёркивание только при наведении).
 */
export function findArticleDecorations(doc: PmNode, articles: Article[], taken: ExclusionRange[]): DecorationSet {
  const matches = findArticleMatches(doc, articles)
    .filter((m) => !taken.some((t) => m.pmFrom < t.to && t.from < m.pmTo));
  if (!matches.length) return DecorationSet.empty;
  const seen = new Set<string>();
  return DecorationSet.create(doc, matches.map((m) => {
    const first = !seen.has(m.character.id);
    seen.add(m.character.id);
    return Decoration.inline(m.pmFrom, m.pmTo, {
      class: first ? 'enc-mention-first' : 'enc-mention',
      'data-enc-id': m.character.id,
    });
  }));
}

export const ArticleHighlight = Extension.create<ArticleHighlightOptions>({
  name: 'articleHighlight',

  addOptions() {
    return { getArticles: () => [], getTaken: () => [], getEnabled: () => true };
  },

  addProseMirrorPlugins() {
    const { getArticles, getTaken, getEnabled } = this.options;
    const compute = (doc: PmNode) => {
      const articles = getArticles();
      return getEnabled() && articles.length ? findArticleDecorations(doc, articles, getTaken(doc)) : DecorationSet.empty;
    };

    return [
      new Plugin({
        key: ARTICLE_HIGHLIGHT_KEY,
        state: {
          init: (_, state) => compute(state.doc),
          apply(tr, old) {
            const next = tr.getMeta(ARTICLE_HIGHLIGHT_KEY) as DecorationSet | undefined;
            if (next) return next;
            return tr.docChanged ? old.map(tr.mapping, tr.doc) : old;
          },
        },
        props: { decorations: (state) => ARTICLE_HIGHLIGHT_KEY.getState(state) },
        view: (editorView) => {
          let timer: ReturnType<typeof setTimeout> | null = null;
          const run = (delay: number) => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
              editorView.dispatch(editorView.state.tr.setMeta(ARTICLE_HIGHLIGHT_KEY, compute(editorView.state.doc)));
            }, delay);
          };
          run(0);
          return {
            update(view, prev) { if (!view.state.doc.eq(prev.doc)) run(300); },
            destroy() { if (timer) clearTimeout(timer); },
          };
        },
      }),
    ];
  },
});
