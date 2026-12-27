import { useEffect, useMemo, useState } from 'react';
import { isBlankChapterHtml, sanitizeChapterHtml } from '../lib/sanitizeChapter';
import { useQueryClient } from '@tanstack/react-query';
import { getVersionContent, createVersion, type ChapterVersionMeta } from '../lib/versions';
import { updateChapter, getChapterState, countWords, type ChapterMeta } from '../lib/chapters';
import { FOREIGN_VERSION_PREFIX } from '../lib/chapterSync';
import { ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';
import { stripSoftHyphensFromHtml } from './RichEditor';
import { invalidateBookStats, QUERY_KEYS } from '../lib/queries';
import type { RestoreHold } from '../lib/useChapterAutosave';
import { toUserMessage } from '../lib/errors';
import { formatDay } from '../lib/dates';

type WordDiff = { type: 'same' | 'added' | 'removed'; text: string };
type ParaDiff = { type: 'same'; text: string } | { type: 'changed'; parts: WordDiff[] } | { type: 'added'; text: string } | { type: 'removed'; text: string };

const BLOCK_BREAK = /<\/?(?:p|h[1-6]|li|ul|ol|blockquote|pre|div|tr|table|section|article)(?:\s[^>]*)?>|<(?:br|hr)(?:\s[^>]*)?\/?>/gi;
const CELL_BREAK = /<\/(?:td|th)>/gi;

function extractParas(html: string): string[] {
  const withBreaks = stripSoftHyphensFromHtml(html)
    .replace(/\r?\n/g, ' ')
    .replace(CELL_BREAK, ' ')
    .replace(BLOCK_BREAK, '\n');
  const text = typeof DOMParser !== 'undefined'
    ? (new DOMParser().parseFromString(withBreaks, 'text/html').body.textContent ?? '')
    : withBreaks.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ');
  return text
    .split('\n')
    .map((p) => p.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

// Разметка без пробелов между тегами: так видно, отличается ли оформление, а не отступы в записи.
function markup(html: string): string {
  return stripSoftHyphensFromHtml(html).replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim();
}

function lcsIndices(a: string[], b: string[]): [number, number][] {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  const pairs: [number, number][] = [];
  let i = m, j = n;
  while (i > 0 && j > 0) {
    if (a[i - 1] === b[j - 1]) { pairs.unshift([i - 1, j - 1]); i--; j--; }
    else if (dp[i - 1][j] >= dp[i][j - 1]) i--;
    else j--;
  }
  return pairs;
}

function diffWords(before: string, after: string): WordDiff[] {
  const a = before.split(/\s+/).filter(Boolean);
  const b = after.split(/\s+/).filter(Boolean);
  const pairs = lcsIndices(a, b);
  const result: WordDiff[] = [];
  let ai = 0, bi = 0, pi = 0;
  while (pi <= pairs.length) {
    const [na, nb] = pi < pairs.length ? pairs[pi] : [a.length, b.length];
    while (ai < na) { result.push({ type: 'removed', text: a[ai++] }); }
    while (bi < nb) { result.push({ type: 'added', text: b[bi++] }); }
    if (pi < pairs.length) { result.push({ type: 'same', text: a[na] }); ai = na + 1; bi = nb + 1; }
    pi++;
  }
  return result;
}

// Соседние слова одного вида — одним куском: подпись «В копии» или «Сейчас» звучит раз на кусок.
function groupWords(parts: WordDiff[]): WordDiff[] {
  const groups: WordDiff[] = [];
  for (const part of parts) {
    const last = groups[groups.length - 1];
    if (last?.type === part.type) last.text += ` ${part.text}`;
    else groups.push({ ...part });
  }
  return groups;
}

function computeDiff(snapHtml: string, curHtml: string): ParaDiff[] {
  const snapParas = extractParas(snapHtml);
  const curParas = extractParas(curHtml);
  const pairs = lcsIndices(snapParas, curParas);
  const result: ParaDiff[] = [];
  let si = 0, ci = 0, pi = 0;
  while (pi <= pairs.length) {
    const [ns, nc] = pi < pairs.length ? pairs[pi] : [snapParas.length, curParas.length];
    while (si < ns && ci < nc) {
      result.push({ type: 'changed', parts: diffWords(snapParas[si++], curParas[ci++]) });
    }
    while (si < ns) { result.push({ type: 'removed', text: snapParas[si++] }); }
    while (ci < nc) { result.push({ type: 'added', text: curParas[ci++] }); }
    if (pi < pairs.length) { result.push({ type: 'same', text: snapParas[ns] }); si = ns + 1; ci = nc + 1; }
    pi++;
  }
  return result;
}

interface VersionModalProps {
  open: boolean;
  version: ChapterVersionMeta | null;
  chapterId: string;
  bookId: string;
  userId: string;
  currentContent: string;
  onBeforeRestore?: () => Promise<RestoreHold | void>;
  onRebase?: (chapterId: string, updatedAt: string, words?: number) => void;
  onClose: () => void;
  /** `keptForeign` — на сервере лежал другой текст, он сохранён отдельной версией. */
  onRestored: (content: string, keptForeign: boolean) => void;
}

export function VersionModal({
  open,
  version,
  chapterId,
  bookId,
  userId,
  currentContent,
  onBeforeRestore,
  onRebase,
  onClose,
  onRestored,
}: VersionModalProps) {
  const queryClient = useQueryClient();
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [showDiff, setShowDiff] = useState(false);

  const diff = useMemo(
    () => (open && !loading && content !== null ? computeDiff(content, currentContent) : null),
    [open, loading, content, currentContent],
  );

  // Слова те же, а абзацы, заголовки или выделение другие: сравнение по словам этого не покажет (B-56).
  const formatOnly = useMemo(
    () => diff !== null && content !== null && diff.every((p) => p.type === 'same') && markup(content) !== markup(currentContent),
    [diff, content, currentContent],
  );

  const safeContent = useMemo(
    () => (content !== null ? sanitizeChapterHtml(content) : ''),
    [content],
  );

  useEffect(() => {
    setShowDiff(false);
    setConfirm(false);
    if (!version) return;
    let active = true;
    setLoading(true);
    setContent(null);
    setLoadError(null);
    setRestoreError(null);
    getVersionContent(version.id)
      .then((res) => {
        if (active) setContent(res);
      })
      .catch((err: unknown) => {
        if (active) {
          setContent(null);
          setLoadError(toUserMessage(err, 'Не удалось загрузить содержимое версии. Попробуйте ещё раз.'));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version?.id, attempt]);

  // Пока версия записывается, окно не закрываем: за ним редактор, и набранное там перетёрлось бы ответом (B-48).
  const close = () => { if (!restoring) onClose(); };

  async function handleRestore() {
    if (content === null || !version) return;
    // Глава могла смениться горячей клавишей при открытой модалке —
    // версию главы A нельзя записывать в главу B.
    if (version.chapter_id !== chapterId) {
      setRestoreError('Эта версия относится к другой главе. Откройте её из нужной главы.');
      return;
    }
    setRestoring(true);
    setRestoreError(null);
    let held: RestoreHold | void = undefined;
    try {
      // Снимок текущего контента как точка отмены. Первым: не вышло — редактор и очередь не тронуты.
      await createVersion(chapterId, userId, currentContent, countWords(currentContent), 'manual');
      // Отменяем незаписанный автосейв редактора и ждём запрос в полёте ДО записи:
      // иначе он долетит после restore и затрёт восстановленную версию.
      held = await onBeforeRestore?.();
      // Главу могли переписать не здесь (соавтор, другое устройство): тот текст — тоже в «Версии».
      const server = await getChapterState(chapterId);
      if (!server) throw new Error('Главу удалили в другом окне или на другом устройстве.');
      const keptForeign = Boolean(server.content)
        && server.content !== currentContent
        && !held?.seen.includes(server.content);
      if (keptForeign) {
        const time = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
        await createVersion(chapterId, userId, server.content, countWords(server.content), 'manual', `${FOREIGN_VERSION_PREFIX} · ${time}`);
      }
      // Старые версии могли сохраниться с мягкими переносами — в БД их не возвращаем.
      const clean = stripSoftHyphensFromHtml(content);
      const restored = await updateChapter(chapterId, { content: clean, words: countWords(clean) }, server.updated_at);
      onRebase?.(chapterId, restored.updated_at, restored.words);
      queryClient.setQueryData<{ id: string; content: string }>(
        QUERY_KEYS.chapterContent(chapterId),
        { id: chapterId, content: clean },
      );
      queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId), (prev) =>
        prev
          ? prev.map((c) => (c.id === chapterId ? { ...c, words: restored.words, updated_at: restored.updated_at } : c))
          : prev,
      );
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterVersions(chapterId) });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapters(bookId) });
      void invalidateBookStats(queryClient, bookId);
      onRestored(clean, keptForeign);
      onClose();
    } catch (e) {
      held?.resume();
      setRestoreError(toUserMessage(e, 'Не удалось восстановить версию. Попробуйте ещё раз.'));
    } finally {
      setRestoring(false);
    }
  }

  const label = version ? (version.label ?? formatDate(version.created_at)) : '';
  const meta = version
    ? (version.label
      ? `${formatDateFull(version.created_at)} · ${version.word_count ?? 0} сл.`
      : `${triggerLabel(version.trigger)} · ${version.word_count ?? 0} сл.`)
    : '';
  const currentWords = countWords(currentContent);
  const delta = (version?.word_count ?? 0) - currentWords;

  return (
    <>
      <Dialog open={open} onClose={close} label="Версия главы" width={560} flush className="version-dialog">
        <div style={{
          padding: '16px 18px', borderBottom: '1px solid var(--border-soft)',
          display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between',
        }}>
          <div>
            <div className="version-dialog__title" style={{ fontSize: 'var(--fs-md)', fontWeight: 600, color: 'var(--ink)' }}>{label}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2 }}>
              <span style={{ font: '400 var(--fs-meta) var(--font-mono)', color: 'var(--ink-4)' }}>{meta}</span>
              {delta !== 0 && (
                <span style={{
                  font: '500 var(--fs-label) var(--font-mono)',
                  color: delta > 0 ? 'var(--accent)' : 'var(--danger)',
                  background: delta > 0 ? 'oklch(from var(--accent) l c h / 0.1)' : 'oklch(from var(--danger) l c h / 0.1)',
                  padding: '1px 6px', borderRadius: 'var(--r-1)',
                }}>
                  на {Math.abs(delta)} сл. {delta > 0 ? 'больше' : 'меньше'}, чем сейчас
                </span>
              )}
            </div>
          </div>
          <button className="tb-btn" onClick={close} disabled={restoring} aria-label="Закрыть" title="Закрыть" style={{ color: 'var(--ink-3)' }}>✕</button>
        </div>

        <div className="dialog__body" style={{
          background: showDiff ? 'var(--bg)' : 'var(--paper)',
          padding: '24px 32px',
          fontFamily: 'var(--font-serif)', fontSize: 'var(--fs-lg)', lineHeight: 1.78,
          color: showDiff ? 'var(--ink)' : 'var(--paper-ink)',
        }}>
          {loading && (
            <span style={{ color: 'var(--paper-ink-2)', fontFamily: 'var(--font-ui)', fontSize: 'var(--fs-ui)' }}>
              Загрузка…
            </span>
          )}
          {!loading && loadError && (
            <div role="alert" style={{ color: 'var(--paper-ink)', fontFamily: 'var(--font-ui)', fontSize: 'var(--fs-ui)', padding: '16px 0' }}>
              <p style={{ margin: '0 0 12px' }}>{loadError}</p>
              <button type="button" className="btn btn--primary" onClick={() => setAttempt((n) => n + 1)}>Повторить</button>
            </div>
          )}
          {!loading && !loadError && content !== null && !showDiff && (
            isBlankChapterHtml(safeContent) ? (
              <p style={{ margin: 0, font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--paper-ink-2)' }}>В этой версии нет текста.</p>
            ) : (
              <div dangerouslySetInnerHTML={{ __html: safeContent }} />
            )
          )}
          {!loading && showDiff && diff && (() => {
            const hasChanges = diff.some(p => p.type !== 'same');
            if (!hasChanges && formatOnly) {
              return (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '40px 0', color: 'var(--ink-3)', textAlign: 'center' }}>
                  <span style={{ fontSize: 'var(--fs-headline)' }}>≈</span>
                  <span style={{ font: '400 var(--fs-ui) var(--font-ui)' }}>Слова те же, различается только оформление: абзацы, заголовки или выделение.</span>
                  <span style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-4)' }}>Восстановление изменит вид текста.</span>
                </div>
              );
            }
            if (!hasChanges) {
              return (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '40px 0', color: 'var(--ink-4)' }}>
                  <span style={{ fontSize: 'var(--fs-headline)' }}>≡</span>
                  <span style={{ font: '400 var(--fs-ui) var(--font-ui)' }}>С момента этого снимка текст не менялся</span>
                </div>
              );
            }
            return (
              <div style={{ fontFamily: 'var(--font-serif)', fontSize: 'var(--fs-lg)', lineHeight: 1.78 }}>
                <p style={{ margin: '0 0 1em', font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-4)' }}>
                  Зачёркнуто — было в копии, подсвечено — стоит сейчас
                </p>
                {diff.map((part, i) => {
                  if (part.type === 'same') {
                    return <p key={i} style={{ margin: '0 0 0.75em', color: 'var(--ink-3)' }}>{part.text}</p>;
                  }
                  if (part.type === 'added') {
                    return (
                      <p key={i} style={{ margin: '0 0 0.75em', background: 'oklch(0.5 0.18 145 / 0.22)', borderRadius: 3, padding: '2px 6px' }}>
                        <span className="sr-only">Сейчас: </span>{part.text}
                      </p>
                    );
                  }
                  if (part.type === 'removed') {
                    return (
                      <p key={i} style={{ margin: '0 0 0.75em', background: 'oklch(0.5 0.18 25 / 0.18)', borderRadius: 3, padding: '2px 6px', textDecoration: 'line-through', color: 'var(--ink-3)' }}>
                        <span className="sr-only">В копии: </span>{part.text}
                      </p>
                    );
                  }
                  return (
                    <p key={i} style={{ margin: '0 0 0.75em' }}>
                      {groupWords(part.parts).map((w, wi) => {
                        if (w.type === 'same') return <span key={wi}>{w.text} </span>;
                        if (w.type === 'added') return (
                          <mark key={wi} style={{ background: 'oklch(0.5 0.2 145 / 0.25)', color: 'inherit', borderRadius: 2, padding: '1px 2px' }}><span className="sr-only">Сейчас: </span>{w.text} </mark>
                        );
                        return (
                          <del key={wi} style={{ background: 'oklch(0.5 0.2 25 / 0.2)', color: 'var(--ink-3)', textDecoration: 'line-through', borderRadius: 2, padding: '1px 2px' }}><span className="sr-only">В копии: </span>{w.text} </del>
                        );
                      })}
                    </p>
                  );
                })}
              </div>
            );
          })()}
        </div>

        {restoreError && (
          <div style={{ padding: '6px 18px', background: 'oklch(0.65 0.18 25 / 0.10)', borderTop: '1px solid oklch(0.65 0.18 25 / 0.2)', color: 'var(--danger)', fontSize: 'var(--fs-sm)' }}>
            {restoreError}
          </div>
        )}
        <div style={{
          padding: '12px 18px', borderTop: '1px solid var(--border-soft)',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8,
        }}>
          <button
            className="btn btn--ghost"
            style={{ fontSize: 'var(--fs-sm)' }}
            onClick={() => setShowDiff(v => !v)}
            disabled={loading || !diff}
          >
            {showDiff ? 'Показать версию' : (() => {
              if (!diff) return 'Показать изменения';
              const n = diff.filter(p => p.type !== 'same').length;
              return n > 0 ? `Изменения · ${n}` : 'Показать изменения';
            })()}
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn--ghost" onClick={close} disabled={restoring}>Отмена</button>
            <button
              className="btn btn--primary"
              onClick={() => setConfirm(true)}
              disabled={loading || restoring || content === null}
            >
              Восстановить
            </button>
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={confirm}
        confirmLabel="Восстановить"
        message={`Текущий текст главы будет заменён версией «${label}». Он сохранится в «Версиях», и его можно будет вернуть.${formatOnly ? ' Слова те же, но оформление отличается: изменится вид текста.' : ''}`}
        onConfirm={() => { setConfirm(false); void handleRestore(); }}
        onCancel={() => setConfirm(false)}
      />
    </>
  );
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const time = d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `Сегодня, ${time}`;
  if (d.toDateString() === yesterday.toDateString()) return `Вчера, ${time}`;
  return `${formatDay(iso, 'long', now)}, ${time}`;
}

function formatDateFull(iso: string): string {
  return new Date(iso).toLocaleDateString('ru', { day: 'numeric', month: 'long', year: 'numeric' });
}

function triggerLabel(t: string): string {
  const map: Record<string, string> = {
    beforeunload: 'при закрытии',
    chapter_switch: 'смена главы',
    timer: 'авто',
    manual: 'вручную',
  };
  return map[t] ?? t;
}
