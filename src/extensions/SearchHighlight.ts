import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { search, SearchQuery, setSearchState } from 'prosemirror-search';
import { findHits, resolveHit, searchQuery } from '../lib/bookSearch';
import type { SearchJump } from '../lib/searchJump';

type Range = { from: number; to: number } | null;

// Выбранное совпадение выделяется своей меткой, а не выделением текста: иначе набор
// заменил бы найденное, а над ним всплыла бы панель форматирования.
const ACTIVE_KEY = new PluginKey<Range>('bookSearchActive');

const NO_QUERY = new SearchQuery({ search: '' });

// Дописанное плагинами (пустой абзац за списком) — не правка: подсветку не гасит.
const isEdit = (tr: Transaction) => tr.docChanged && !tr.getMeta('appendedTransaction');

function clearTransaction(view: Pick<EditorView, 'state'>) {
  return setSearchState(view.state.tr, NO_QUERY)
    .setMeta(ACTIVE_KEY, { range: null })
    // Служебная транзакция не должна выглядеть правкой автора и запускать сохранение.
    .setMeta('preventUpdate', true);
}

function activePlugin() {
  return new Plugin<Range>({
    key: ACTIVE_KEY,
    state: {
      init: () => null,
      apply(tr, value) {
        const meta = tr.getMeta(ACTIVE_KEY) as { range: Range } | undefined;
        if (meta) return meta.range;
        return isEdit(tr) ? null : value;
      },
    },
    // Первая же правка гасит подсветку.
    appendTransaction(transactions, oldState, newState) {
      if (!ACTIVE_KEY.getState(oldState) || !transactions.some(isEdit)) return null;
      return clearTransaction({ state: newState });
    },
    props: {
      decorations(state) {
        const range = ACTIVE_KEY.getState(state);
        return range
          ? DecorationSet.create(state.doc, [Decoration.inline(range.from, range.to, { class: 'book-search-active' })])
          : null;
      },
    },
    view(view) {
      const onKey = (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || event.isComposing || !ACTIVE_KEY.getState(view.state)) return;
        // Открытое окно забирает клавишу себе.
        if (document.querySelector('[aria-modal="true"]')) return;
        event.preventDefault();
        view.dispatch(clearTransaction(view));
      };
      // На перехвате: «Фокус» и панели должны увидеть, что клавиша уже занята.
      document.addEventListener('keydown', onKey, true);
      return { destroy: () => document.removeEventListener('keydown', onKey, true) };
    },
  });
}

export const SearchHighlight = Extension.create({
  name: 'bookSearch',
  addProseMirrorPlugins() {
    return [search(), activePlugin()];
  },
});

/** Ставит курсор на совпадение, подсвечивает все и прокручивает. `false` — фрагмента уже нет. */
export function showSearchHit(view: EditorView, jump: SearchJump): boolean {
  const query = searchQuery(jump.query);
  const hits = findHits(view.state.doc, jump.query);
  const index = resolveHit(hits, jump);
  if (!query || index < 0) return false;
  const { from, to } = hits[index];
  const tr = setSearchState(view.state.tr, query);
  tr.setSelection(TextSelection.create(tr.doc, from))
    .setMeta(ACTIVE_KEY, { range: { from, to } })
    .setMeta('preventUpdate', true);
  view.dispatch(tr);
  // tr.scrollIntoView() не работает, пока фокус вне редактора.
  view.dom.querySelector('.book-search-active')?.scrollIntoView({ block: 'center' });
  return true;
}
