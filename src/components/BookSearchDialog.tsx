// Окно «Поиск по книге»: совпадения по главам и свободным сценам и переход к выбранному.
// Описание: docs/features/editor.md.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { findHits, htmlToDoc, type SearchHit } from '../lib/bookSearch';
import { loadBookCorpus, type BookCorpus, type SearchSource } from '../lib/bookSearchSources';
import { lastQueryOf, rememberQuery } from '../lib/bookSearchStore';
import { readDraft } from '../lib/chapterDrafts';
import { plural } from '../lib/i18n';
import { offlineChapters } from '../lib/offlineEntities';
import { getOutboxItem } from '../lib/offlineStore';
import { QUERY_KEYS } from '../lib/queries';
import { SEARCH_JUMP_STATE, type SearchJump } from '../lib/searchJump';
import { searchPattern } from '../lib/searchPattern';

const INPUT_DELAY_MS = 200;
const PAGE = 100;
/** Разбор длинной книги отдаёт поток, чтобы набор в поле не замирал. */
const PARSE_SLICE_MS = 16;

interface Props {
  bookId: string;
  open: boolean;
  onClose: () => void;
  /** Что открыто в редакторе под окном: его текст новее сохранённого. */
  openChapterId: string | null;
  openDraftId: string | null;
}

interface Parsed {
  corpus: BookCorpus;
  docs: { source: SearchSource; doc: PmNode }[];
}

type DocCache = Map<string, { html: string; doc: PmNode }>;

const titleOf = (source: SearchSource) => source.title.trim() || 'Без названия';

/** Редактор берёт текст главы из кэша; отставшая копия не содержала бы найденного. */
async function dropStaleCopy(queryClient: QueryClient, chapterId: string, html: string) {
  const queryKey = QUERY_KEYS.chapterContent(chapterId);
  const cached = queryClient.getQueryData<{ content: string }>(queryKey);
  if (!cached || cached.content === html || readDraft(chapterId)) return;
  if (await getOutboxItem(offlineChapters.key(chapterId))) return;
  queryClient.removeQueries({ queryKey, exact: true });
}

export default function BookSearchDialog({ bookId, open, onClose, openChapterId, openDraftId }: Props) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(() => lastQueryOf(bookId));
  const [debounced, setDebounced] = useState(query);
  const [corpus, setCorpus] = useState<BookCorpus | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const docCache = useRef<DocCache>(new Map());
  const openedOn = useRef({ openChapterId, openDraftId });
  openedOn.current = { openChapterId, openDraftId };

  useEffect(() => {
    const timer = setTimeout(() => { setDebounced(query); setLimit(PAGE); }, INPUT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query]);

  // Тексты перечитываются при каждом открытии: пока окно было закрыто, их могли изменить.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setCorpus(null);
    setFailed(false);
    loadBookCorpus({ queryClient, bookId, ...openedOn.current }).then(
      (next) => { if (!cancelled) setCorpus(next); },
      () => { if (!cancelled) setFailed(true); },
    );
    return () => { cancelled = true; };
  }, [open, attempt, bookId, queryClient]);

  useEffect(() => {
    if (!corpus) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const docs: Parsed['docs'] = [];
    let next = 0;
    const step = () => {
      const started = performance.now();
      try {
        while (next < corpus.sources.length && performance.now() - started < PARSE_SLICE_MS) {
          const source = corpus.sources[next++];
          const key = `${source.kind}:${source.id}`;
          let entry = docCache.current.get(key);
          if (entry?.html !== source.html) {
            entry = { html: source.html, doc: htmlToDoc(source.html) };
            docCache.current.set(key, entry);
          }
          docs.push({ source, doc: entry.doc });
        }
      } catch {
        setFailed(true);
        return;
      }
      if (next < corpus.sources.length) timer = setTimeout(step, 0);
      else setParsed({ corpus, docs });
    };
    timer = setTimeout(step, 0);
    return () => clearTimeout(timer);
  }, [corpus]);

  const searchable = searchPattern(debounced) !== null;
  const ready = corpus !== null && parsed?.corpus === corpus;
  const groups = useMemo(() => {
    if (!ready || !searchable) return null;
    return parsed!.docs
      .map(({ source, doc }) => ({ source, hits: findHits(doc, debounced) }))
      .filter((group) => group.hits.length > 0);
  }, [ready, searchable, parsed, debounced]);
  const total = groups?.reduce((sum, group) => sum + group.hits.length, 0) ?? 0;

  const why = corpus?.reason === 'offline' ? 'нет сети' : 'ошибка загрузки';
  const warnings: string[] = [];
  if (corpus?.uncheckedChapters) {
    const n = corpus.uncheckedChapters;
    warnings.push(`${n} ${plural(n, 'глава не проверена', 'главы не проверены', 'глав не проверено')}: ${why}.`);
  }
  if (corpus?.draftsUnchecked) warnings.push(`Свободные сцены не проверены: ${why}.`);
  if (corpus?.listStale) warnings.push(`Список глав не обновился: ${why}. В книге может быть больше, чем проверено.`);

  let status = 'Ищет по тексту всех глав и свободных сцен.';
  if (failed) status = 'Не удалось прочитать тексты книги.';
  else if (!searchable) {
    // Пока идёт задержка ввода, достаточный запрос ещё не стал искомым.
    if (searchPattern(query) !== null) status = 'Проверяю…';
    else if (query.trim()) status = 'Введите хотя бы 2 знака.';
  } else if (!groups) status = 'Проверяю…';
  else if (total > 0) status = `${total} ${plural(total, 'совпадение', 'совпадения', 'совпадений')}`;
  else status = warnings.length ? 'В проверенном ничего не найдено.' : 'Ничего не найдено';

  const change = (value: string) => {
    setQuery(value);
    rememberQuery(bookId, value);
  };

  const go = async (source: SearchSource, index: number, hit: SearchHit) => {
    const { kind, id } = source;
    if (kind === 'chapter' && id !== openedOn.current.openChapterId) {
      await dropStaleCopy(queryClient, id, source.html);
    }
    const jump: SearchJump = {
      kind, id, query: debounced, index,
      before: hit.before, match: hit.match, after: hit.after,
      nonce: Date.now(),
    };
    onClose();
    const to = { pathname: `/books/${bookId}/editor`, search: `?${kind}=${id}` };
    navigate(to, {
      replace: location.pathname === to.pathname && location.search === to.search,
      state: { [SEARCH_JUMP_STATE]: jump },
    });
  };

  let left = limit;
  let draftsTitled = false;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      label="Поиск по книге"
      width={560}
      flush
      initialFocusRef={inputRef}
      className="book-search ym-hide-content ym-disable-keys"
    >
      <div className="book-search__head">
        <input
          ref={inputRef}
          className="input"
          type="text"
          enterKeyHint="search"
          aria-label="Что искать в книге"
          placeholder="Слово или фраза"
          autoComplete="off"
          value={query}
          onChange={(e) => change(e.target.value)}
          onFocus={(e) => e.target.select()}
        />
        <button type="button" className="tb-btn" onClick={onClose} aria-label="Закрыть" title="Закрыть">
          <Icon name="close" size={16} />
        </button>
      </div>

      <div className="book-search__meta">
        <div role="status">{status}</div>
        {warnings.map((warning) => <div key={warning} className="book-search__warn">{warning}</div>)}
        {(failed || warnings.length > 0) && (
          <button type="button" className="btn btn--sm" onClick={() => setAttempt((a) => a + 1)}>Повторить</button>
        )}
      </div>

      <div className="dialog__body book-search__body">
        {groups?.map(({ source, hits }) => {
          if (left <= 0) return null;
          const shown = hits.slice(0, left);
          left -= shown.length;
          const heading = source.kind === 'draft' && !draftsTitled;
          if (heading) draftsTitled = true;
          return (
            <Fragment key={`${source.kind}:${source.id}`}>
              {heading && <h3 className="book-search__section">Свободные сцены</h3>}
              {/* Не aria-label: его Sentry кладёт в «крошки», а название — текст автора. */}
              <section aria-labelledby={`book-search-${source.id}`}>
                <h4 id={`book-search-${source.id}`} className="book-search__title">
                  {titleOf(source)} <span className="book-search__count">{hits.length}</span>
                </h4>
                <ul className="book-search__list">
                  {shown.map((hit, index) => (
                    <li key={hit.from}>
                      <button type="button" className="book-search__hit" onClick={() => void go(source, index, hit)}>
                        {hit.before}<mark>{hit.match}</mark>{hit.after}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            </Fragment>
          );
        })}
        {total > limit && (
          <button type="button" className="btn btn--sm" onClick={() => setLimit((n) => n + PAGE)}>Показать ещё</button>
        )}
      </div>
    </Dialog>
  );
}
