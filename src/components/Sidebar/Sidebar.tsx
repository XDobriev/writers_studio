import { useState, useEffect, useRef, useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useDropdownPosition } from '../../lib/useDropdownPosition';
import { Icon } from '../Icon';
import { LogoMark } from '../LogoMark';
import { NOVEL } from '../../data/sample';
import { type ChapterMeta, type ChapterStatus, type ChapterActions } from '../../lib/chapters';
import { type DraftScene, type DraftSceneActions } from '../../lib/draftScenes';
import { computeChapterRanks } from '../../lib/chapterNumbering';
import type { Book } from '../../lib/supabase';
import { useBookMutations } from '../../lib/useBookMutations';
import { Skeleton } from '../Skeleton';
import { SidebarNav } from './SidebarNav';
import type { DemoSection } from '../../lib/demoLinks';
import { SidebarFoot } from './SidebarFoot';
import { OwnBookInvite } from '../OwnBookInvite';
import { ConfirmDialog } from '../ConfirmDialog';
import { ConvertDraftModal, DeleteDraftDialog, InsertDraftModal } from '../DraftModals';
import { useFeatureFlag } from '../../lib/useFeatureFlag';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import { focusMenu, onMenuKeyDown } from '../../lib/menuKeys';
import { useFocusAfterDelete } from '../../lib/useModalFocus';
import { useErrorState } from '../../lib/useErrorState';
import { ErrorBanner } from '../ErrorBanner';
import { useProfile } from '../../lib/queries';
import { useAuth } from '../../lib/auth';
import { isBookOwner } from '../../lib/collaborators';
import { deleteChapterQuestion } from '../../lib/deletedChapters';
import { toUserMessage } from '../../lib/errors';

const SB_STATUS_LABEL: Record<ChapterStatus, string> = {
  draft: 'Черновик',
  progress: 'В работе',
  done: 'Готово',
};

const SB_STATUS_COLOR: Record<ChapterStatus, string> = {
  draft: 'var(--ink-4)',
  progress: 'var(--accent-2)',
  done: 'var(--ok)',
};

interface SidebarProps {
  book?: Book | null;
  chapters?: ChapterMeta[];
  activeChapterId?: string | null;
  chapterActions?: ChapterActions;
  draftScenes?: DraftScene[];
  activeDraftId?: string | null;
  draftActions?: DraftSceneActions;
  subtitle?: string;
  children?: ReactNode;
  /** Демо-режим: скрывает share (книга не сохраняется). */
  demo?: boolean;
  /** Какой раздел открыт в демо. */
  demoSection?: DemoSection;
}

export function Sidebar({
  book,
  chapters,
  activeChapterId,
  chapterActions,
  draftScenes,
  activeDraftId,
  draftActions,
  subtitle,
  children,
  demo = false,
  demoSection = 'editor',
}: SidebarProps) {
  const { onSelectChapter, onOpenedByKeyboard, onCreateChapter, onStatusChange, onTypeChange, onDeleteChapter, onChapterHover } = chapterActions ?? {};
  const { load: draftsLoad, onSelectDraft, onDeleteDraft, onConvertDraftToChapter, onInsertDraftIntoChapter } = draftActions ?? {};
  // Без списка новая сцена встала бы на место и под именем уже существующей.
  const onCreateDraft = draftsLoad?.failed ? undefined : draftActions?.onCreateDraft;
  const isReal = Boolean(chapters);
  const showDraftSection = Boolean(draftScenes || draftActions);
  const bookMutations = useBookMutations();
  const { user } = useAuth();
  // Публичная ссылка пишет в books — это может только владелец.
  const isOwner = isBookOwner(book, user?.id);
  // Профиль владельца читает только сам владелец (RLS): соавтору запрос вернул бы 406.
  // Соавтор видит автора из поля книги «Автор».
  const { data: authorProfile } = useProfile(demo || !isOwner ? undefined : book?.user_id);
  const [statusMenuFor, setStatusMenuFor] = useState<string | null>(null);
  const [deleteConfirmFor, setDeleteConfirmFor] = useState<string | null>(null);
  /** После «Отмена» фокус возвращается на «Удалить главу»: сама «Отмена» исчезла. */
  const [cancelledFor, setCancelledFor] = useState<string | null>(null);
  const [draftsExpanded, setDraftsExpanded] = useState(true);
  const [draftMenuFor, setDraftMenuFor] = useState<string | null>(null);
  const [convertDraftId, setConvertDraftId] = useState<string | null>(null);
  const [insertDraftId, setInsertDraftId] = useState<string | null>(null);
  // Сама сцена, не id: из списка она уходит раньше ответа сервера, а вопрос ещё на экране.
  const [draftToDelete, setDraftToDelete] = useState<DraftScene | null>(null);
  const statusMenuRef = useRef<HTMLButtonElement>(null);
  const draftMenuRef = useRef<HTMLButtonElement>(null);
  const chapterRanks = useMemo(() => computeChapterRanks(chapters ?? []), [chapters]);
  const hasChapterMenu = Boolean(onStatusChange || onTypeChange || onDeleteChapter);
  const dropdownStyle = useDropdownPosition(statusMenuRef, statusMenuFor, { estimatedHeight: 360 });
  const draftDropdownStyle = useDropdownPosition(draftMenuRef, draftMenuFor, { estimatedHeight: 130 });
  const draftList = draftScenes ?? [];

  // Пункт меню исчезает вместе с фокусом: до действия фокус возвращается на кнопку меню,
  // после удаления переходит на соседнюю строку. Окна сцены вернут его туда же при закрытии.
  const addChapterRef = useRef<HTMLButtonElement>(null);
  const addDraftRef = useRef<HTMLButtonElement>(null);
  const focusAfterChapterDelete = useFocusAfterDelete(chapters, addChapterRef);
  const focusAfterDraftDelete = useFocusAfterDelete(draftToDelete ? undefined : draftScenes, addDraftRef);
  const closeChapterMenu = () => { statusMenuRef.current?.focus(); setStatusMenuFor(null); };
  const closeDraftMenu = () => { draftMenuRef.current?.focus(); setDraftMenuFor(null); };

  useEffect(() => {
    if (activeDraftId) setDraftsExpanded(true);
  }, [activeDraftId]);

  useEscapeToClose(Boolean(draftMenuFor), () => {
    setDraftMenuFor(null);
    draftMenuRef.current?.focus();
  });
  const [shareToken, setShareToken] = useState<string | null>(book?.share_token ?? null);
  // Синхронизация со свежими данными книги — без неё устаревший persisted-кэш
  // (react-query показывает старое значение, потом тихо ревалидирует в фоне)
  // навсегда запирает shareToken в null, и повторный клик «Поделиться»
  // сгенерирует новый токен, молча инвалидировав уже разосланную ссылку.
  useEffect(() => { setShareToken(book?.share_token ?? null); }, [book?.share_token]);
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);
  const [confirmingShare, setConfirmingShare] = useState(false);
  // Кэш книги обновляется раньше ответа сервера: до подтверждения ссылка ещё действует.
  const [revoking, setRevoking] = useState(false);
  const { enabled: shareEnabled } = useFeatureFlag('share_book_enabled');
  const { error: shareError, setError: setShareError, clearError: clearShareError } = useErrorState();

  // Браузер может не дать буфер обмена (Safari — всегда, если запись идёт после ответа сервера):
  // тогда показываем саму ссылку, иначе автор думает, что она уже скопирована.
  const [uncopiedToken, setUncopiedToken] = useState<string | null>(null);
  const shareLink = (token: string) => `${window.location.origin}/share/${token}`;

  async function copyShareLink(token: string) {
    try {
      await navigator.clipboard.writeText(shareLink(token));
      setUncopiedToken(null);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setUncopiedToken(token);
    }
  }

  async function handleShare() {
    if (!book?.id || sharing) return;
    setSharing(true);
    clearShareError();
    const token = crypto.randomUUID();
    try {
      await bookMutations.update(book.id, { share_token: token });
      setShareToken(token);
      void copyShareLink(token);
    } catch (e) {
      setShareError(toUserMessage(e, 'Не удалось создать ссылку. Попробуйте ещё раз.'));
    } finally {
      setSharing(false);
    }
  }

  async function handleCopy() {
    if (shareToken) await copyShareLink(shareToken);
  }

  async function handleDisable() {
    if (!book?.id || sharing) return;
    setSharing(true);
    setRevoking(true);
    clearShareError();
    try {
      await bookMutations.update(book.id, { share_token: null });
      setShareToken(null);
      setCopied(false);
    } catch (e) {
      setShareError(toUserMessage(e, 'Не удалось отозвать доступ. Попробуйте ещё раз.'));
    } finally {
      setSharing(false);
      setRevoking(false);
    }
  }

  useEffect(() => {
    if (!statusMenuFor) {
      setDeleteConfirmFor(null);
      setCancelledFor(null);
    }
  }, [statusMenuFor]);

  useEscapeToClose(Boolean(statusMenuFor), () => {
    setStatusMenuFor(null);
    setDeleteConfirmFor(null);
    statusMenuRef.current?.focus();
  });

  // Активная глава может оказаться ниже края — на невысоком окне до неё не видно ни одной строки.
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = bodyRef.current?.querySelector('.sb-list .sb-item--on');
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeChapterId, activeDraftId, chapters?.length, draftList.length]);

  const bid = book?.id ?? '';
  // Название демо-романа — только в демо: пока своя книга грузится, чужое имя не подставляется.
  const bookTitle = book?.title ?? (demo ? NOVEL.title : 'Загрузка…');
  return (
    <aside className="sb">
      <div className="sb-head">
        <Link to="/books" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 0', margin: '-10px 0 -4px', textDecoration: 'none' }}>
          <LogoMark size={20} />
          <span style={{ font: '500 var(--fs-meta) var(--font-mono)', letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-3)' }}>авторская студия</span>
        </Link>
        {bid ? (
          <Link to={`/books/${bid}`} className="sb-book-title" title={bookTitle} style={{ textDecoration: 'none' }}>{bookTitle}</Link>
        ) : (
          <div className="sb-book-title" title={bookTitle}>{bookTitle}</div>
        )}
        <div className="sb-book-author">
          {subtitle ?? (book ? [book.author || authorProfile?.display_name?.trim(), book.genres?.length ? book.genres.join(', ') : book.genre].filter(Boolean).join(' · ') || 'без описания' : demo ? `${NOVEL.author} · ${NOVEL.genre}` : '')}
        </div>
        {!demo && book?.id && shareEnabled && isOwner && (
          <div style={{ marginTop: 8, display: 'flex', gap: 4 }}>
            {shareToken || revoking ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  title="Скопировать ссылку"
                  disabled={revoking}
                  className="sb-share-btn"
                  style={{ flex: 1, color: copied ? 'var(--ok)' : 'var(--ink-2)', transition: 'color var(--dur-fast)', animation: copied ? 'scale-flash 0.2s ease-out' : undefined }}
                >
                  {copied ? '✓ Скопировано' : '🔗 Ссылка'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingRevoke(true)}
                  disabled={sharing}
                  title="Отозвать доступ — ссылка перестанет работать безвозвратно"
                  aria-label={revoking ? undefined : 'Отозвать доступ по ссылке'}
                  className="sb-share-btn"
                  style={{ color: 'var(--danger)' }}
                >
                  {revoking ? 'Отзываем доступ…' : 'Отозвать'}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingShare(true)}
                disabled={sharing}
                className="sb-share-btn"
                style={{ color: 'var(--ink-3)', width: '100%' }}
              >
                Поделиться
              </button>
            )}
          </div>
        )}
        {shareToken && uncopiedToken === shareToken && !revoking && (
          <div role="status" className="sb-share-link">
            Браузер не дал скопировать ссылку. Скопируйте её отсюда:
            <input
              className="input"
              aria-label="Ссылка на книгу для читателей"
              readOnly
              value={shareLink(shareToken)}
              onFocus={(e) => e.currentTarget.select()}
              onClick={(e) => e.currentTarget.select()}
            />
          </div>
        )}
        {shareError && (
          <ErrorBanner message={shareError} onDismiss={clearShareError} size="sm" style={{ marginTop: 8 }} />
        )}
      </div>

      <ConfirmDialog
        open={confirmingShare}
        message="Книгу сможет прочитать любой, у кого есть ссылка, — без входа в аккаунт. Будут видны все главы, включая незаконченные, и правки, которые вы внесёте позже. Заметки, герои и свободные сцены не показываются. Доступ можно отозвать."
        confirmLabel="Создать ссылку"
        tone="primary"
        onCancel={() => setConfirmingShare(false)}
        onConfirm={async () => {
          await handleShare();
          setConfirmingShare(false);
        }}
      />

      <ConfirmDialog
        open={confirmingRevoke}
        message="Ссылка перестанет открываться сразу, восстановить её нельзя. Страницу, которую читатель уже открыл, это не закроет: загруженный текст останется у него до перезагрузки."
        confirmLabel="Отозвать доступ"
        onCancel={() => setConfirmingRevoke(false)}
        onConfirm={async () => {
          await handleDisable();
          setConfirmingRevoke(false);
        }}
      />

      {/* Разделы и главы прокручиваются одним списком: на невысоком окне закреплённые разделы
          оставляли главам 2–3 строки. Закреплены только шапка и футер. */}
      <div className="sb-body" ref={bodyRef}>
      <SidebarNav bookId={bid} demoSection={demo ? demoSection : undefined} />

      <nav aria-label="Главы книги">
      {isReal ? (
        <>
          <div className="sb-section">
            <span className="sb-section-title">Главы</span>
            {onCreateChapter && (
              <button
                type="button"
                onClick={onCreateChapter}
                title="Новая глава"
                aria-label="Новая глава"
                className="sb-section-add"
              >
                <Icon name="plus" size={13} />
              </button>
            )}
          </div>
          <div className="sb-list">
            {chapters!.length === 0 && (
              <div style={{ padding: '8px 14px', font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-4)' }}>
                Пока нет глав.
              </div>
            )}
            {chapters!.map((c, i) => (
              <div key={c.id} style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <button
                  type="button"
                  onClick={(e) => {
                    onSelectChapter?.(c.id);
                    // Enter и Space дают click без счётчика (detail 0), мышь и касание — с ним: курсор уводим только с клавиатуры.
                    if (e.detail === 0) onOpenedByKeyboard?.(c.id);
                  }}
                  onMouseEnter={() => onChapterHover?.(c.id)}
                  className={'sb-item' + (activeChapterId === c.id ? ' sb-item--on' : '')}
                  style={{ flex: 1, width: '100%', textAlign: 'left', cursor: 'pointer' }}
                >
                  <span className="sb-item-num">{(!demo && chapterRanks.get(c.id)?.displayNumber) || String(i + 1).padStart(2, '0')}</span>
                  <span className="sb-item-title" title={c.title || 'Без названия'}>{c.title || 'Без названия'}</span>
                </button>
                <div style={{ position: 'relative', flexShrink: 0, marginRight: 10 }}>
                  {hasChapterMenu ? (
                    <>
                      <button
                        ref={statusMenuFor === c.id ? statusMenuRef : null}
                        type="button"
                        onClick={() => setStatusMenuFor(statusMenuFor === c.id ? null : c.id)}
                        title={`Статус: ${SB_STATUS_LABEL[c.status]}`}
                        aria-label={`Статус главы «${c.title || 'Без названия'}»: ${SB_STATUS_LABEL[c.status]}`}
                        aria-haspopup="menu"
                        aria-expanded={statusMenuFor === c.id}
                        data-focus-id={c.id}
                        className="sb-status-btn"
                      >
                        <span style={{ width: 6, height: 6, borderRadius: 'var(--r-full)', background: SB_STATUS_COLOR[c.status], display: 'block' }} />
                      </button>
                      {statusMenuFor === c.id && (
                        <>
                          <div
                            style={{ position: 'fixed', inset: 0, zIndex: 'calc(var(--z-dropdown) - 1)' }}
                            onMouseDown={() => { setStatusMenuFor(null); setDeleteConfirmFor(null); }}
                          />
                          {dropdownStyle && (
                            <div
                              role="menu"
                              aria-label="Действия с главой"
                              ref={focusMenu}
                              onKeyDown={(e) => onMenuKeyDown(e, () => setStatusMenuFor(null), statusMenuRef.current)}
                              style={{ ...dropdownStyle, background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-6)', padding: 4, minWidth: 154, boxShadow: 'var(--shadow-pop)', animation: 'dropdown-in 0.12s cubic-bezier(0.22, 1, 0.36, 1) both', overscrollBehavior: 'contain' }}
                            >
                              {onStatusChange && (
                                <>
                                  <div style={{ font: '500 var(--fs-label) var(--font-mono)', color: 'var(--ink-4)', letterSpacing: '0.12em', textTransform: 'uppercase', padding: '4px 8px 6px' }}>Статус</div>
                                  {(['draft', 'progress', 'done'] as ChapterStatus[]).map((s) => (
                                    <button
                                      key={s}
                                      type="button"
                                      role="menuitemradio"
                                      aria-checked={c.status === s}
                                      onClick={() => { closeChapterMenu(); onStatusChange(c.id, s); }}
                                      className="ctx-item"
                                      style={c.status === s ? { background: 'var(--bg-deep)' } : undefined}
                                    >
                                      <span style={{ width: 6, height: 6, borderRadius: 'var(--r-full)', background: SB_STATUS_COLOR[s], flexShrink: 0 }} />
                                      {SB_STATUS_LABEL[s]}
                                      {c.status === s && <span style={{ marginLeft: 'auto', font: '400 var(--fs-label) var(--font-mono)', color: 'var(--ink-4)' }}>✓</span>}
                                    </button>
                                  ))}
                                </>
                              )}
                              {onStatusChange && (onTypeChange || onDeleteChapter) && (
                                <div role="separator" style={{ height: 1, background: 'var(--border-soft)', margin: '4px 0' }} />
                              )}
                              {onTypeChange && (
                                <>
                                  <div style={{ font: '500 var(--fs-label) var(--font-mono)', color: 'var(--ink-4)', letterSpacing: '0.12em', textTransform: 'uppercase', padding: '4px 8px 6px' }}>Тип главы</div>
                                  {(
                                    [
                                      { type: 'regular', label: 'Обычная глава' },
                                      { type: 'prologue', label: 'Пролог' },
                                      { type: 'epilogue', label: 'Эпилог' },
                                      { type: 'interlude', label: 'Интерлюдия' },
                                      { type: 'special', label: 'Без номера' },
                                    ] as const
                                  ).map((t) => {
                                    const isCurrent = (chapterRanks.get(c.id)?.type ?? 'regular') === t.type;
                                    return (
                                      <button
                                        key={t.type}
                                        type="button"
                                        role="menuitemradio"
                                        aria-checked={isCurrent}
                                        onClick={() => { closeChapterMenu(); onTypeChange(c.id, t.type); }}
                                        className="ctx-item"
                                        style={isCurrent ? { background: 'var(--bg-deep)' } : undefined}
                                      >
                                        {t.label}
                                        {isCurrent && <span style={{ marginLeft: 'auto', font: '400 var(--fs-label) var(--font-mono)', color: 'var(--ink-4)' }}>✓</span>}
                                      </button>
                                    );
                                  })}
                                </>
                              )}
                              {onTypeChange && onDeleteChapter && (
                                <div role="separator" style={{ height: 1, background: 'var(--border-soft)', margin: '4px 0' }} />
                              )}
                              {onDeleteChapter && (
                                deleteConfirmFor === c.id ? (
                                  <div style={{ padding: '6px 8px' }}>
                                    <div style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-3)', marginBottom: 8, lineHeight: 1.4, maxWidth: 360, overflowWrap: 'anywhere' }}>
                                      {deleteChapterQuestion(c.title, demo)}
                                    </div>
                                    <div className="inline-confirm">
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => { closeChapterMenu(); focusAfterChapterDelete(c.id, chapters!); onDeleteChapter(c.id); }}
                                        className="btn-inline-danger"
                                      >Удалить</button>
                                      <button
                                        type="button"
                                        role="menuitem"
                                        autoFocus
                                        onClick={() => { setDeleteConfirmFor(null); setCancelledFor(c.id); }}
                                        className="btn-inline-cancel"
                                        style={{ background: 'var(--bg-deep)' }}
                                      >Отмена</button>
                                    </div>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    autoFocus={cancelledFor === c.id}
                                    onClick={() => setDeleteConfirmFor(c.id)}
                                    className="ctx-item ctx-item--danger"
                                  >
                                    Удалить главу
                                  </button>
                                )
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </>
                  ) : (
                    <span
                      role="img"
                      title={`Статус: ${SB_STATUS_LABEL[c.status]}`}
                      aria-label={`Статус: ${SB_STATUS_LABEL[c.status]}`}
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, margin: -4 }}
                    >
                      <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: 'var(--r-full)', background: SB_STATUS_COLOR[c.status], display: 'block' }} />
                    </span>
                  )}
                </div>
              </div>
            ))}
            {onCreateChapter && (
              <button
                ref={addChapterRef}
                type="button"
                onClick={onCreateChapter}
                className="sb-item sb-item--add"
              >
                <span className="sb-item-num"><Icon name="plus" size={13} /></span>
                <span className="sb-item-title">Новая глава</span>
                <span />
              </button>
            )}
          </div>

          {showDraftSection && (
            <>
              <div className="sb-section" style={{ marginTop: 4 }}>
                <button
                  type="button"
                  className="sb-drafts-toggle"
                  onClick={() => setDraftsExpanded((v) => !v)}
                  aria-expanded={draftsExpanded}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    color: 'inherit',
                    textAlign: 'left',
                    flex: 1,
                    minWidth: 0,
                  }}
                >
                  <span
                    style={{
                      display: 'inline-flex',
                      color: 'var(--ink-4)',
                      transform: draftsExpanded ? 'rotate(0deg)' : 'rotate(-90deg)',
                      transition: 'transform var(--dur-fast)',
                    }}
                  >
                    <Icon name="chevd" size={12} />
                  </span>
                  <span className="sb-section-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    Черновики / Свободные сцены{draftsLoad ? '' : ` (${draftList.length})`}
                  </span>
                </button>
                {onCreateDraft && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftsExpanded(true);
                      onCreateDraft();
                    }}
                    title="Новый черновик сцены"
                    aria-label="Новый черновик сцены"
                    className="sb-section-add"
                  >
                    <Icon name="plus" size={13} />
                  </button>
                )}
              </div>
              {draftsExpanded && (
                <div className="sb-list">
                  {draftsLoad?.failed && (
                    <div role="alert" style={{ padding: '6px 14px 10px', font: '400 var(--fs-sm)/1.5 var(--font-ui)', color: 'var(--ink-3)' }}>
                      <div>Сцены не загрузились, но они на месте.</div>
                      <button type="button" className="btn" style={{ marginTop: 8 }} disabled={draftsLoad.retrying} onClick={draftsLoad.retry}>
                        {draftsLoad.retrying ? 'Загружаем…' : 'Повторить'}
                      </button>
                    </div>
                  )}
                  {draftList.length === 0 && !draftsLoad && !onCreateDraft && (
                    <div style={{ padding: '6px 14px', font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-4)' }}>
                      Нет свободных сцен.
                    </div>
                  )}
                  {draftList.map((d) => (
                    <div key={d.id} style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                      <button
                        type="button"
                        onClick={() => onSelectDraft?.(d.id)}
                        className={'sb-item' + (activeDraftId === d.id ? ' sb-item--on' : '')}
                        style={{ flex: 1, width: '100%', textAlign: 'left', cursor: 'pointer' }}
                      >
                        <span className="sb-item-num" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <Icon name="feather" size={12} />
                        </span>
                        <span className="sb-item-title" title={d.title || 'Без названия'}>{d.title || 'Без названия'}</span>
                        <span className="sb-item-meta">{d.words} сл</span>
                      </button>
                      {(onConvertDraftToChapter || onInsertDraftIntoChapter || onDeleteDraft) && (
                        <div style={{ position: 'relative', flexShrink: 0, marginRight: 10 }}>
                          <button
                            ref={draftMenuFor === d.id ? draftMenuRef : null}
                            type="button"
                            onClick={() => setDraftMenuFor(draftMenuFor === d.id ? null : d.id)}
                            title="Действия с черновиком"
                            aria-label={`Действия с черновиком: ${d.title || 'Без названия'}`}
                            aria-haspopup="menu"
                            aria-expanded={draftMenuFor === d.id}
                            data-focus-id={d.id}
                            className="sb-status-btn"
                            style={{
                              background: draftMenuFor === d.id ? 'var(--surface-2)' : 'none',
                              color: draftMenuFor === d.id ? 'var(--ink)' : 'var(--ink-3)',
                            }}
                          >
                            <Icon name="moremenu" size={13} />
                          </button>
                          {draftMenuFor === d.id && (
                            <>
                              <div
                                style={{ position: 'fixed', inset: 0, zIndex: 'calc(var(--z-dropdown) - 1)' }}
                                onMouseDown={() => setDraftMenuFor(null)}
                              />
                              {draftDropdownStyle && (
                                <div
                                  className="ctx-menu"
                                  role="menu"
                                  aria-label="Действия с черновиком"
                                  ref={focusMenu}
                                  onKeyDown={(e) => onMenuKeyDown(e, () => setDraftMenuFor(null), draftMenuRef.current)}
                                  style={{
                                    ...draftDropdownStyle,
                                    background: 'var(--surface)',
                                    border: '1px solid var(--border-soft)',
                                    borderRadius: 'var(--r-6)',
                                    padding: 4,
                                    minWidth: 230,
                                    boxShadow: 'var(--shadow-pop)',
                                    animation: 'dropdown-in 0.12s cubic-bezier(0.22, 1, 0.36, 1) both',
                                    overscrollBehavior: 'contain',
                                  }}
                                >
                                  {onConvertDraftToChapter && (
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="ctx-item"
                                      onClick={() => {
                                        closeDraftMenu();
                                        setConvertDraftId(d.id);
                                      }}
                                    >
                                      <Icon name="book" size={13} />
                                      <span>Превратить в отдельную главу…</span>
                                    </button>
                                  )}
                                  {onInsertDraftIntoChapter && chapters && chapters.length > 0 && (
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="ctx-item"
                                      onClick={() => {
                                        closeDraftMenu();
                                        setInsertDraftId(d.id);
                                      }}
                                    >
                                      <Icon name="plus" size={13} />
                                      <span>Вставить в существующую главу…</span>
                                    </button>
                                  )}
                                  {onDeleteDraft && (onConvertDraftToChapter || (onInsertDraftIntoChapter && chapters && chapters.length > 0)) && (
                                    <div role="separator" style={{ height: 1, background: 'var(--border-soft)', margin: '4px 0' }} />
                                  )}
                                  {onDeleteDraft && (
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="ctx-item ctx-item--danger"
                                      onClick={() => {
                                        closeDraftMenu();
                                        setDraftToDelete(d);
                                      }}
                                    >
                                      <Icon name="trash" size={13} />
                                      <span>Удалить черновик</span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                  {onCreateDraft && (
                    <button ref={addDraftRef} type="button" onClick={onCreateDraft} className="sb-item sb-item--add">
                      <span className="sb-item-num"><Icon name="plus" size={13} /></span>
                      <span className="sb-item-title">Новая сцена</span>
                      <span />
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </>
      ) : children ? children : Boolean(book?.id) ? (
        <>
          <div className="sb-section">
            <span className="sb-section-title">Главы</span>
          </div>
          <div className="sb-list">
            <div style={{ padding: '8px 14px' }}>
              <Skeleton lines={5} height={14} />
            </div>
          </div>
        </>
      ) : (
        <div style={{ padding: '6px 12px 0' }}>
          <Link to="/books" className="sb-item" style={{ color: 'var(--ink-3)' }}>
            <span style={{ display: 'flex', justifyContent: 'center', color: 'var(--ink-3)' }}><Icon name="arrows" size={14} /></span>
            <span className="sb-item-title" style={{ color: 'var(--ink-3)' }}>← Все книги</span>
            <span />
          </Link>
        </div>
      )}

      </nav>
      </div>{/* /sb-body */}

      <ConvertDraftModal
        open={Boolean(convertDraftId)}
        chapters={chapters ?? []}
        onCancel={() => setConvertDraftId(null)}
        onConfirm={(placement) => {
          if (convertDraftId && onConvertDraftToChapter) {
            void onConvertDraftToChapter(convertDraftId, placement);
          }
          setConvertDraftId(null);
        }}
      />

      <InsertDraftModal
        open={Boolean(insertDraftId && chapters && chapters.length > 0)}
        chapters={chapters ?? []}
        onCancel={() => setInsertDraftId(null)}
        onConfirm={(targetChapterId, position) => {
          if (insertDraftId && onInsertDraftIntoChapter) {
            void onInsertDraftIntoChapter(insertDraftId, targetChapterId, position);
          }
          setInsertDraftId(null);
        }}
      />

      <DeleteDraftDialog
        scene={draftToDelete}
        onCancel={() => setDraftToDelete(null)}
        onConfirm={async () => {
          if (draftToDelete && onDeleteDraft) {
            focusAfterDraftDelete(draftToDelete.id, draftList);
            await onDeleteDraft(draftToDelete.id);
          }
          setDraftToDelete(null);
        }}
      />

      {!demo && book && <OwnBookInvite book={book} />}
      {!demo && <SidebarFoot />}
    </aside>
  );
}
