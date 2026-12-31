// Окно «Поиск и замена по книге»: совпадения по главам, свободным сценам и хронологии,
// переход к выбранному и замена по подтверждению (F-16). Описание: docs/features/editor.md.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { useAuth } from '../lib/auth';
import { replaceBookMatches, type ReplaceBookResult } from '../lib/bookReplace';
import { findHits, findPlainHits, htmlToDoc, type SearchHit } from '../lib/bookSearch';
import { loadBookCorpus, loadTimelineSources, type BookCorpus, type SearchSource } from '../lib/bookSearchSources';
import { getBookSearchInitial, lastQueryOf, rememberQuery, useBookSearchRevision } from '../lib/bookSearchStore';
import { readDraft } from '../lib/chapterDrafts';
import { plural } from '../lib/i18n';
import { offlineChapters } from '../lib/offlineEntities';
import { getOutboxItem } from '../lib/offlineStore';
import { QUERY_KEYS } from '../lib/queries';
import { SEARCH_JUMP_STATE, type SearchJump } from '../lib/searchJump';
import { searchPattern } from '../lib/searchPattern';
import { isNavigatorOffline } from '../lib/useOnlineStatus';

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

interface HitGroup {
  source: SearchSource;
  doc?: PmNode;
  hits: SearchHit[];
}

type DocCache = Map<string, { html: string; doc: PmNode }>;

const isTouch = () => window.matchMedia('(pointer: coarse)').matches;

/** Листают результаты: клавиатура больше не нужна, а места ей уходит полэкрана. */
function hideKeyboard() {
  const field = document.activeElement;
  if (field instanceof HTMLInputElement && field.type === 'text') field.blur();
}

const titleOf = (source: SearchSource) => source.title.trim() || 'Без названия';
const hitKey = (source: SearchSource, hit: SearchHit) =>
  `${source.kind}:${source.id}:${hit.field ?? ''}:${hit.from}:${hit.to}`;

function scopeSummary(chapters: number, drafts: number, timeline: number): string {
  const parts: string[] = [];
  if (chapters > 0) parts.push(`${chapters} ${plural(chapters, 'главе', 'главах', 'главах')}`);
  if (drafts > 0) parts.push(`${drafts} ${plural(drafts, 'сцене', 'сценах', 'сценах')}`);
  if (timeline > 0) parts.push(`${timeline} ${plural(timeline, 'событии хронологии', 'событиях хронологии', 'событиях хронологии')}`);
  return parts.join(', ');
}

function formatReplaceResult(res: ReplaceBookResult): string {
  if (res.replacedHits === 0 && res.failedTitles.length === 0 && res.rescued === 0) return 'Текст не изменился.';
  const parts: string[] = [];
  if (res.replacedHits > 0) {
    const where = scopeSummary(res.chaptersUpdated, res.draftsUpdated, res.timelineUpdated);
    parts.push(`Заменено ${res.replacedHits} ${plural(res.replacedHits, 'совпадение', 'совпадения', 'совпадений')}${where ? ` в ${where}` : ''}.`);
  }
  if (res.queuedOffline > 0) parts.push('Часть правок сохранена локально и отправится при возврате сети.');
  else if (res.queuedOnline > 0) parts.push('Часть правок поставлена в очередь и отправится автоматически.');
  if (res.conflicts > 0) parts.push('В части глав был чужой текст — он сохранён в «Версиях».');
  if (res.draftConflicts > 0) parts.push('В части свободных сцен был чужой текст — он сохранён отдельной сценой.');
  if (res.rescued > 0) {
    parts.push(res.rescued === 1
      ? 'Удалённый в другом окне текст с заменой сохранён отдельной свободной сценой.'
      : `Удалённые в другом окне тексты с заменами сохранены отдельными свободными сценами (${res.rescued}).`);
  }
  if (res.failedTitles.length > 0) parts.push(`Не удалось обновить: ${res.failedTitles.join(', ')}.`);
  return parts.join(' ');
}

/** Редактор берёт текст главы из кэша; отставшая копия не содержала бы найденного. */
async function dropStaleCopy(queryClient: QueryClient, chapterId: string, html: string) {
  const queryKey = QUERY_KEYS.chapterContent(chapterId);
  const cached = queryClient.getQueryData<{ content: string }>(queryKey);
  if (!cached || cached.content === html || readDraft(chapterId)) return;
  if (await getOutboxItem(offlineChapters.key(chapterId))) return;
  queryClient.removeQueries({ queryKey, exact: true });
}

export default function BookSearchDialog({ bookId, open, onClose, openChapterId, openDraftId }: Props) {
  const { session, isOfflineSession } = useAuth();
  const openRevision = useBookSearchRevision();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const inputRef = useRef<HTMLInputElement>(null);
  const replaceTriggerRef = useRef<HTMLButtonElement>(null);
  const confirmCancelRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState(() => lastQueryOf(bookId));
  const [debounced, setDebounced] = useState(query);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [replacement, setReplacement] = useState('');
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set());
  const [confirming, setConfirming] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [replaceMessage, setReplaceMessage] = useState<string | null>(null);
  const [corpus, setCorpus] = useState<BookCorpus | null>(null);
  const [timeline, setTimeline] = useState<{ sources: SearchSource[]; unchecked: boolean; reason: 'offline' | 'error' } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const docCache = useRef<DocCache>(new Map());
  const openedOn = useRef({ openChapterId, openDraftId });
  openedOn.current = { openChapterId, openDraftId };

  // Подхватываем начальные параметры при открытии (например, из переименования героя).
  useEffect(() => {
    if (!open) return;
    const initial = getBookSearchInitial();
    setConfirming(false);
    setReplaceMessage(null);
    setExcluded(new Set());
    if (initial) {
      if (initial.query !== undefined) {
        setQuery(initial.query);
        setDebounced(initial.query);
        rememberQuery(bookId, initial.query);
      }
      setReplacement(initial.replace ?? '');
      if (initial.mode === 'replace') setReplaceOpen(true);
      else if (initial.mode === 'search') setReplaceOpen(false);
    } else {
      setReplacement('');
      setReplaceOpen(false);
    }
  }, [open, bookId, openRevision]);

  useEffect(() => {
    if (confirming) confirmCancelRef.current?.focus();
  }, [confirming]);

  useEffect(() => {
    const timer = setTimeout(() => { setDebounced(query); setLimit(PAGE); }, INPUT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    setExcluded(new Set());
    setConfirming(false);
  }, [debounced, corpus]);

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

  // Хронология грузится отдельно: её сбой или медленный ответ не задерживает поиск по главам.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setTimeline(null);
    loadTimelineSources(queryClient, bookId).then(
      (next) => { if (!cancelled) setTimeline(next); },
      () => { if (!cancelled) setTimeline({ sources: [], unchecked: true, reason: 'error' }); },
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
  // Замена ждёт хронологию: выбор показывают целиком. Обычный поиск показывает главы сразу.
  const ready = corpus !== null && parsed?.corpus === corpus && (!replaceOpen || timeline !== null);
  const groups = useMemo<HitGroup[] | null>(() => {
    if (!ready || !searchable) return null;
    const docGroups: HitGroup[] = parsed!.docs
      .map(({ source, doc }) => ({ source, doc, hits: findHits(doc, debounced) }))
      .filter((group) => group.hits.length > 0);
    if (!timeline) return docGroups;
    const timelineGroups: HitGroup[] = timeline.sources
      .map((source) => {
        const ev = source.timelineEvent;
        if (!ev) return { source, hits: [] };
        const hits = [
          ...findPlainHits(ev.title, debounced, 'title'),
          ...findPlainHits(ev.description ?? '', debounced, 'description'),
        ];
        return { source, hits };
      })
      .filter((group) => group.hits.length > 0);
    return [...docGroups, ...timelineGroups];
  }, [ready, searchable, parsed, debounced, timeline]);
  const total = groups?.reduce((sum, group) => sum + group.hits.length, 0) ?? 0;
  const inTimeline = groups?.reduce((sum, group) => sum + (group.source.kind === 'timeline' ? group.hits.length : 0), 0) ?? 0;

  const selectedTargets = useMemo(() => {
    if (!groups || !replaceOpen) return [];
    return groups
      .map((g) => ({
        source: g.source,
        doc: g.doc,
        hits: g.hits.filter((h) => !excluded.has(hitKey(g.source, h))),
      }))
      .filter((t) => t.hits.length > 0);
  }, [groups, replaceOpen, excluded]);
  const selectedCount = selectedTargets.reduce((sum, t) => sum + t.hits.length, 0);
  const selectedChapters = selectedTargets.filter((t) => t.source.kind === 'chapter').length;
  const selectedDrafts = selectedTargets.filter((t) => t.source.kind === 'draft').length;
  const selectedTimeline = selectedTargets.filter((t) => t.source.kind === 'timeline').length;
  const versionedChapters = selectedTargets.filter((t) => t.source.kind === 'chapter' && t.source.id !== openChapterId).length;
  const hasOpenChapter = openChapterId !== null
    && selectedTargets.some((t) => t.source.kind === 'chapter' && t.source.id === openChapterId);
  const hasOpenDraft = openDraftId !== null
    && selectedTargets.some((t) => t.source.kind === 'draft' && t.source.id === openDraftId);
  const canVersionOnline = !isOfflineSession && !isNavigatorOffline();
  const undoHints: string[] = [];
  if (canVersionOnline && versionedChapters > 0) {
    undoHints.push('Прежний текст глав сохранится в «Версиях».');
  }
  if (hasOpenChapter) {
    undoHints.push('Правку в открытой главе можно отменить через Ctrl+Z.');
  } else if (hasOpenDraft) {
    undoHints.push('Правку в открытой сцене можно отменить через Ctrl+Z.');
  }
  const querySettled = query === debounced;

  const why = corpus?.reason === 'offline' ? 'нет сети' : 'ошибка загрузки';
  const warnings: string[] = [];
  if (corpus?.uncheckedChapters) {
    const n = corpus.uncheckedChapters;
    warnings.push(`${n} ${plural(n, 'глава не проверена', 'главы не проверены', 'глав не проверено')}: ${why}.`);
  }
  if (corpus?.draftsUnchecked) warnings.push(`Свободные сцены не проверены: ${why}.`);
  if (timeline?.unchecked) {
    warnings.push(`Хронология не проверена: ${timeline.reason === 'offline' ? 'нет сети' : 'ошибка загрузки'}.`);
  }
  if (corpus?.listStale) warnings.push(`Список глав не обновился: ${why}. В книге может быть больше, чем проверено.`);

  let status = 'Ищет по главам, свободным сценам и хронологии.';
  if (failed) status = 'Не удалось прочитать тексты книги.';
  else if (!searchable) {
    // Пока идёт задержка ввода, достаточный запрос ещё не стал искомым.
    if (searchPattern(query) !== null) status = 'Проверяю…';
    else if (query.trim()) status = 'Введите хотя бы 2 знака.';
  } else if (!groups || (total === 0 && !timeline)) status = 'Проверяю…';
  else if (total > 0) {
    status = `${total} ${plural(total, 'совпадение', 'совпадения', 'совпадений')}`;
    if (!timeline) status += ', проверяю хронологию…';
    // События стоят после глав: в длинном списке они за «Показать ещё».
    else if (total > limit && inTimeline > 0) status += `, из них в хронологии: ${inTimeline}`;
  } else status = warnings.length ? 'В проверенном ничего не найдено.' : 'Ничего не найдено';

  const change = (value: string) => {
    setQuery(value);
    setConfirming(false);
    setReplaceMessage(null);
    rememberQuery(bookId, value);
  };

  const cancelConfirm = () => {
    setConfirming(false);
    replaceTriggerRef.current?.focus();
  };

  const toggleHit = (key: string) => {
    setConfirming(false);
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAll = () => {
    if (!groups) return;
    setConfirming(false);
    if (selectedCount > 0) {
      const all = new Set<string>();
      for (const g of groups) for (const h of g.hits) all.add(hitKey(g.source, h));
      setExcluded(all);
    } else {
      setExcluded(new Set());
    }
  };

  const runReplace = async () => {
    if (replacing || selectedTargets.length === 0) return;
    setReplacing(true);
    setConfirming(false);
    try {
      const res = await replaceBookMatches({
        bookId,
        userId: session?.user?.id,
        isOfflineSession,
        queryClient,
        targets: selectedTargets,
        replacement,
      });
      setReplaceMessage(formatReplaceResult(res));
      setAttempt((a) => a + 1);
    } catch {
      setReplaceMessage('Не удалось выполнить замену.');
    } finally {
      setReplacing(false);
    }
  };

  const go = async (source: SearchSource, index: number, hit: SearchHit) => {
    if (replacing) return;
    if (source.kind === 'timeline') {
      onClose();
      const pathname = `/books/${bookId}/timeline`;
      navigate({ pathname, search: `?event=${source.id}` }, { replace: location.pathname === pathname });
      return;
    }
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
  let timelineTitled = false;

  return (
    <Dialog
      open={open}
      onClose={replacing ? () => {} : confirming ? cancelConfirm : onClose}
      label={replaceOpen ? 'Поиск и замена по книге' : 'Поиск по книге'}
      width={560}
      flush
      initialFocusRef={inputRef}
      className="book-search ym-hide-content ym-disable-keys"
    >
      <div className="field-row book-search__head">
        <input
          ref={inputRef}
          className="input"
          type="text"
          enterKeyHint="search"
          aria-label="Что искать в книге"
          placeholder="Слово или фраза"
          autoComplete="off"
          disabled={replacing}
          value={query}
          onChange={(e) => change(e.target.value)}
          onFocus={(e) => e.target.select()}
          // «Найти» на клавиатуре телефона: ищем и так на лету, а клавиатура закрывала результаты
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && isTouch()) e.currentTarget.blur(); }}
        />
        <button
          type="button"
          className={`btn${replaceOpen ? ' book-search__toggle--on' : ''}`}
          aria-pressed={replaceOpen}
          disabled={replacing}
          onClick={() => {
            setReplaceOpen((v) => !v);
            setExcluded(new Set());
            setConfirming(false);
            setReplaceMessage(null);
          }}
        >
          Заменить
        </button>
        <button type="button" className="tb-btn" onClick={onClose} disabled={replacing} aria-label="Закрыть" title="Закрыть">
          <Icon name="close" size={16} />
        </button>
      </div>

      {replaceOpen && (
        <div className="field-row book-search__replace">
          <input
            className="input"
            type="text"
            aria-label="На что заменить"
            placeholder="Заменить на…"
            autoComplete="off"
            disabled={replacing}
            value={replacement}
            onChange={(e) => { setReplacement(e.target.value); setConfirming(false); setReplaceMessage(null); }}
          />
          <button
            ref={replaceTriggerRef}
            type="button"
            className="btn btn--primary"
            disabled={replacing || !querySettled || selectedCount === 0}
            onClick={() => setConfirming(true)}
          >
            {replacing ? 'Заменяю…' : selectedCount > 0 ? `Заменить (${selectedCount})` : 'Заменить'}
          </button>
        </div>
      )}

      {confirming && !replacing && selectedCount > 0 && (
        <div className="book-search__confirm" role="region" aria-label="Подтверждение замены">
          <p className="book-search__confirm-text">
            {replacement === ''
              ? `Удалить ${selectedCount} ${plural(selectedCount, 'совпадение', 'совпадения', 'совпадений')} в ${scopeSummary(selectedChapters, selectedDrafts, selectedTimeline)}?`
              : `Заменить ${selectedCount} ${plural(selectedCount, 'совпадение', 'совпадения', 'совпадений')} на «${replacement}» в ${scopeSummary(selectedChapters, selectedDrafts, selectedTimeline)}?`}
            {undoHints.length > 0 ? ` ${undoHints.join(' ')}` : ''}
          </p>
          <div className="book-search__confirm-actions">
            <button ref={confirmCancelRef} type="button" className="btn btn--sm" onClick={cancelConfirm}>
              Отмена
            </button>
            <button type="button" className="btn btn--primary btn--sm" onClick={() => void runReplace()}>
              {replacement === '' ? 'Да, удалить' : 'Да, заменить'}
            </button>
          </div>
        </div>
      )}

      <div className="book-search__meta">
        <div className="book-search__status-row">
          <div role="status">{status}</div>
          {replaceOpen && total > 0 && (
            <button type="button" className="book-search__select-all" disabled={replacing} onClick={toggleAll}>
              {selectedCount > 0 ? 'Снять все' : 'Выбрать все'}
            </button>
          )}
        </div>
        {replaceMessage && <div className="book-search__result" role="status">{replaceMessage}</div>}
        {warnings.map((warning) => <div key={warning} className="book-search__warn">{warning}</div>)}
        {(failed || warnings.length > 0) && (
          <button type="button" className="btn btn--sm" disabled={replacing} onClick={() => setAttempt((a) => a + 1)}>Повторить</button>
        )}
      </div>

      <div className="dialog__body book-search__body" onTouchMove={hideKeyboard}>
        {groups?.map(({ source, hits }) => {
          if (left <= 0) return null;
          const shown = hits.slice(0, left);
          left -= shown.length;
          const draftHeading = source.kind === 'draft' && !draftsTitled;
          if (draftHeading) draftsTitled = true;
          const timelineHeading = source.kind === 'timeline' && !timelineTitled;
          if (timelineHeading) timelineTitled = true;
          return (
            <Fragment key={`${source.kind}:${source.id}`}>
              {draftHeading && <h3 className="book-search__section">Свободные сцены</h3>}
              {timelineHeading && <h3 className="book-search__section">Хронология</h3>}
              {/* Не aria-label: его Sentry кладёт в «крошки», а название — текст автора. */}
              <section aria-labelledby={`book-search-${source.kind}-${source.id}`}>
                <h4 id={`book-search-${source.kind}-${source.id}`} className="book-search__title">
                  {titleOf(source)} <span className="book-search__count">{hits.length}</span>
                </h4>
                <ul className="book-search__list">
                  {shown.map((hit, index) => {
                    const key = hitKey(source, hit);
                    const hitId = `book-search-hit-${source.kind}-${source.id}-${hit.field ?? 'doc'}-${hit.from}-${hit.to}`;
                    const checked = !excluded.has(key);
                    return (
                      <li key={key} className={replaceOpen ? 'book-search__row' : undefined}>
                        {replaceOpen && (
                          <label className="book-search__check-wrap">
                            <input
                              type="checkbox"
                              className="as-checkbox book-search__check"
                              aria-labelledby={hitId}
                              checked={checked}
                              disabled={replacing}
                              onChange={() => toggleHit(key)}
                            />
                          </label>
                        )}
                        <button id={hitId} type="button" className="book-search__hit" onClick={() => void go(source, index, hit)}>
                          {hit.before}
                          {replaceOpen && checked ? (
                            <>
                              <del className="book-search__del">{hit.match}</del>
                              {replacement !== '' && <ins className="book-search__ins">{replacement}</ins>}
                            </>
                          ) : (
                            <mark>{hit.match}</mark>
                          )}
                          {hit.after}
                        </button>
                      </li>
                    );
                  })}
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
