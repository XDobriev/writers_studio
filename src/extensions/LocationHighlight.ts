import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { DecorationSet, Decoration } from '@tiptap/pm/view';
import type { Node as PmNode } from '@tiptap/pm/model';
import type { Location } from '../lib/locations';
import type { MatchSource } from '../lib/characterMatching';
import { locationMatchSources } from '../lib/locationMentions';
import { findCharacterMatches } from './CharacterHighlight';

export const LOCATION_HIGHLIGHT_KEY = new PluginKey<DecorationSet>('locationHighlight');

export interface LocationHighlightOptions {
  getLocations: () => Location[];
  getEnabled?: () => boolean;
}

// Источники поиска пересобираются только при смене списка мест: правила поиска кэшируются по этому массиву.
const sourcesCache = new WeakMap<Location[], MatchSource[]>();
function sourcesOf(locations: Location[]): MatchSource[] {
  let sources = sourcesCache.get(locations);
  if (!sources) { sources = locationMatchSources(locations); sourcesCache.set(locations, sources); }
  return sources;
}

/** Диапазоны упоминаний мест: подсветка и защита названий от мягких переносов берут их отсюда. */
export function findLocationMatches(doc: PmNode, locations: Location[]) {
  return locations.length ? findCharacterMatches(doc, sourcesOf(locations)) : [];
}

/**
 * Упоминания мест карты в документе: тот же поиск, что у героев (падежи, заглавная буква),
 * название места на части не режется. Первое упоминание в главе — `.loc-mention-first`
 * (тонкое подчёркивание), остальные — `.loc-mention` (подчёркивание только при наведении).
 */
export function findLocationDecorations(doc: PmNode, locations: Location[]): DecorationSet {
  const matches = findLocationMatches(doc, locations);
  if (!matches.length) return DecorationSet.empty;
  const seen = new Set<string>();
  return DecorationSet.create(doc, matches.map((m) => {
    const first = !seen.has(m.character.id);
    seen.add(m.character.id);
    return Decoration.inline(m.pmFrom, m.pmTo, {
      class: first ? 'loc-mention-first' : 'loc-mention',
      'data-loc-id': m.character.id,
      spellcheck: 'false',
    });
  }));
}

export const LocationHighlight = Extension.create<LocationHighlightOptions>({
  name: 'locationHighlight',

  addOptions() {
    return { getLocations: () => [], getEnabled: () => true };
  },

  addProseMirrorPlugins() {
    const { getLocations, getEnabled } = this.options;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const compute = (doc: PmNode) => (getEnabled && !getEnabled() ? DecorationSet.empty : findLocationDecorations(doc, getLocations()));

    return [
      new Plugin({
        key: LOCATION_HIGHLIGHT_KEY,
        state: {
          init: (_, state) => compute(state.doc),
          apply(tr, old) {
            const next = tr.getMeta(LOCATION_HIGHLIGHT_KEY) as DecorationSet | undefined;
            if (next) return next;
            return tr.docChanged ? old.map(tr.mapping, tr.doc) : old;
          },
        },
        props: { decorations: (state) => LOCATION_HIGHLIGHT_KEY.getState(state) },
        view: (editorView) => {
          let destroyed = false;
          const run = (delay: number) => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
              if (destroyed) return;
              editorView.dispatch(editorView.state.tr.setMeta(LOCATION_HIGHLIGHT_KEY, compute(editorView.state.doc)));
            }, delay);
          };
          run(0);
          return {
            update(view, prev) { if (!view.state.doc.eq(prev.doc)) run(300); },
            destroy() { destroyed = true; if (timer) clearTimeout(timer); },
          };
        },
      }),
    ];
  },
});
