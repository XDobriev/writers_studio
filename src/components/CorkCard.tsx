import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Icon } from './Icon';
import { type ChapterMeta, type ChapterStatus } from '../lib/chapters';
import { deleteChapterQuestion } from '../lib/deletedChapters';
import { sortableRoleDescription } from '../lib/dndAccessibility';
import { useKeptDraft } from '../lib/keptDraft';
import { focusMenu, onMenuKeyDown } from '../lib/menuKeys';
import { useAutoResize } from '../lib/useAutoResize';
import { useDropdownPosition } from '../lib/useDropdownPosition';
import { isFocusLost, returnToText } from '../lib/useModalFocus';

const STATUS_LABEL: Record<ChapterStatus, string> = {
  draft: 'черновик',
  progress: 'в работе',
  done: 'готово',
};

export const STATUS_COLOR: Record<ChapterStatus, string> = {
  draft: 'var(--ink-4)',
  progress: 'var(--accent-2)',
  done: 'var(--ok)',
};

const STATUS_ORDER: ChapterStatus[] = ['draft', 'progress', 'done'];
/** Синопсис, который сервер не принял: остаётся в карточке, пока не сохранится. */
const NOTHING_UNSAVED: { text: string | null } = { text: null };
const isSaved = (draft: { text: string | null }) => draft.text === null;

/** Карточка главы на доске: перетаскивание, статус, синопсис. Одна и та же в книге и в демо. */
export function SortableCorkCard({
  c,
  index,
  href,
  onStatusChange,
  onDeleteChapter,
  onSynopsisChange,
  badgeLabel,
  demo = false,
}: {
  c: ChapterMeta;
  index: number;
  href: string;
  onStatusChange: (id: string, status: ChapterStatus) => void;
  onDeleteChapter: (id: string) => void;
  /** false — не сохранилось. */
  onSynopsisChange: (id: string, synopsis: string) => Promise<boolean>;
  badgeLabel?: string;
  /** В демо корзины нет: вопрос перед удалением об этом не говорит. */
  demo?: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  /** После «Отмена» фокус возвращается на «Удалить главу»: сама «Отмена» исчезла. */
  const [cancelled, setCancelled] = useState(false);
  const [editingSynopsis, setEditingSynopsis] = useState(false);
  const [synopsisValue, setSynopsisValue] = useState('');
  const { draft: unsaved, patch: keepUnsaved, reset: forgetUnsaved } = useKeptDraft(`synopsis:${c.id}`, NOTHING_UNSAVED, isSaved);
  const menuRef = useRef<HTMLButtonElement>(null);
  const dropdownStyle = useDropdownPosition(menuRef, menuOpen ? 'open' : null);

  const startSynopsisEdit = (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    setSynopsisValue(c.synopsis ?? '');
    setEditingSynopsis(true);
  };

  const synopsisTextRef = useRef<HTMLDivElement>(null);
  /** Правку закончили клавишей или нажали «Повторить»: поле или кнопка исчезнут, фокус вернуть на синопсис. */
  const backToTextRef = useRef(false);
  const focusRetryRef = useRef(false);
  const showsText = !editingSynopsis && unsaved.text === null;
  useEffect(() => {
    if (!showsText || !backToTextRef.current) return;
    backToTextRef.current = false;
    if (synopsisTextRef.current && isFocusLost(synopsisTextRef.current)) returnToText(synopsisTextRef.current);
  }, [showsText]);

  const saveSynopsis = async (text: string) => {
    forgetUnsaved();
    if (await onSynopsisChange(c.id, text)) return;
    focusRetryRef.current = !!synopsisTextRef.current && document.activeElement === synopsisTextRef.current;
    keepUnsaved({ text });
  };

  const synopsisRef = useAutoResize(editingSynopsis ? synopsisValue : unsaved.text ?? '');
  // Поле выше закрытой карточки. До конца щелчка, который закрыл правку, оно остаётся: иначе строка карточек
  // сжалась бы, и щелчок попал бы мимо цели. На сенсорном экране фокус уходит уже после отпускания пальца.
  const pressRef = useRef({ down: false, close: false });
  useEffect(() => {
    if (!editingSynopsis) return;
    const press = pressRef.current;
    let timer = 0;
    const finish = (delay: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        press.down = false;
        if (press.close) { press.close = false; setEditingSynopsis(false); }
      }, delay);
    };
    const onDown = () => { window.clearTimeout(timer); press.down = true; };
    const onUp = () => finish(300); // щелчка может и не быть: выделяли текст, тянули карточку
    const onClick = () => finish(0);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onUp, true);
    document.addEventListener('click', onClick, true);
    return () => {
      window.clearTimeout(timer);
      press.down = false;
      press.close = false;
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('pointercancel', onUp, true);
    };
  }, [editingSynopsis]);

  const commitSynopsis = () => {
    if (pressRef.current.down) pressRef.current.close = true;
    else setEditingSynopsis(false);
    void saveSynopsis(synopsisValue.trim());
  };

  const handleSynopsisKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Escape — как щелчок мимо поля: набранный синопсис не пропадает.
    if (e.key !== 'Escape' && !(e.key === 'Enter' && (e.ctrlKey || e.metaKey))) return;
    e.preventDefault();
    backToTextRef.current = true;
    commitSynopsis();
  };

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: c.id, attributes: sortableRoleDescription, data: { label: c.title || 'Без названия' } });

  useEffect(() => {
    if (!menuOpen) {
      setDeleteConfirm(false);
      return;
    }
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setMenuOpen(false); setDeleteConfirm(false); }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [menuOpen]);

  return (
    <div
      ref={setNodeRef}
      data-status={c.status}
      style={{
        position: 'relative',
        background: 'var(--surface)',
        border: '1px solid var(--border-soft)',
        borderRadius: 'var(--r-2)',
        minHeight: 180,
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.45 : 1,
      }}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        className="cork-card__drag"
        style={{
          position: 'absolute',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'transparent',
          border: 'none',
          cursor: isDragging ? 'grabbing' : 'grab',
          color: 'var(--ink-4)',
          padding: 0,
          zIndex: 2,
          borderRadius: 'var(--r-1)',
          touchAction: 'none',
        }}
        title="Перетащить"
        aria-label="Перетащить"
      >
        <Icon name="drag" size={12} />
      </button>

      <Link
        to={href}
        style={{ display: 'block', padding: '14px 16px 10px', position: 'relative' }}
      >
        <div style={{ position: 'absolute', top: -6, left: 14, width: 10, height: 10, borderRadius: 'var(--r-full)', background: 'var(--accent-2)', border: '2px solid var(--bg-deep)' }} />
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
          <span style={{ font: '500 var(--fs-label) var(--font-mono)', color: 'var(--accent)', letterSpacing: '0.1em' }}>{badgeLabel ?? `ГЛ. ${String(index + 1).padStart(2, '0')}`}</span>
          <span style={{ flex: 1 }} />
          <span className="cork-card__words">{c.words.toLocaleString('ru')} сл</span>
        </div>
        <div style={{ font: '500 var(--fs-lg) var(--font-serif)', letterSpacing: '-0.005em', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>{c.title || 'Без названия'}</div>
      </Link>

      <div style={{ padding: '0 16px 40px' }}>
        {editingSynopsis || unsaved.text !== null ? (
          <textarea
            ref={synopsisRef}
            // Несохранённое возвращается без фокуса: автор мог уже писать в другой карточке.
            autoFocus={editingSynopsis}
            value={editingSynopsis ? synopsisValue : unsaved.text ?? ''}
            onFocus={() => { if (!editingSynopsis) { setSynopsisValue(unsaved.text ?? ''); setEditingSynopsis(true); } }}
            onChange={(e) => setSynopsisValue(e.target.value)}
            onBlur={commitSynopsis}
            onKeyDown={handleSynopsisKeyDown}
            aria-label={`Краткое содержание: ${c.title || 'Без названия'}`}
            placeholder="Напишите о чём эта глава…"
            style={{
              display: 'block',
              width: '100%',
              margin: '8px 0',
              minHeight: 80,
              maxHeight: 240,
              resize: 'none',
              overflowY: 'auto',
              background: 'var(--bg-deep)',
              border: '1px solid var(--border-input)',
              borderRadius: 'var(--r-1)',
              padding: '6px 8px',
              font: '400 var(--fs-sm)/1.55 var(--font-ui)',
              color: 'var(--ink)',
              outline: 'none',
              boxSizing: 'border-box',
            }}
          />
        ) : (
          <div
            ref={synopsisTextRef}
            role="button"
            tabIndex={0}
            className="cork-card__synopsis"
            onClick={startSynopsisEdit}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') startSynopsisEdit(e); }}
            title="Нажмите, чтобы редактировать синопсис"
          >
            {/* Обрезка строк отдельно от нажимаемого поля: в его отступе проступала бы шестая строка. */}
            <div
              style={{
                fontSize: 'var(--fs-sm)',
                color: c.synopsis ? 'var(--ink-2)' : 'var(--ink-4)',
                lineHeight: 1.55,
                display: '-webkit-box',
                WebkitLineClamp: 5,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
                overflowWrap: 'anywhere',
                fontStyle: c.synopsis ? 'normal' : 'italic',
              }}
            >
              {c.synopsis || 'Нет синопсиса — нажмите, чтобы добавить'}
            </div>
          </div>
        )}
        {!editingSynopsis && unsaved.text !== null && (
          <div role="alert" className="cork-card__unsaved">
            Не сохранено
            <button type="button" className="btn btn--ghost" autoFocus={focusRetryRef.current}
              onClick={() => { backToTextRef.current = true; void saveSynopsis(unsaved.text ?? ''); }}>Повторить</button>
          </div>
        )}
      </div>

      <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, display: 'flex', alignItems: 'center', gap: 6, padding: '10px 16px 14px', borderTop: '1px dashed var(--border-soft)' }}>
        <span style={{ width: 6, height: 6, borderRadius: 'var(--r-full)', background: STATUS_COLOR[c.status], flexShrink: 0 }} />
        <span style={{ font: '400 var(--fs-label) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
          {STATUS_LABEL[c.status]}
        </span>
        <span style={{ flex: 1 }} />
        <div style={{ position: 'relative' }}>
          <button
            ref={menuRef}
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            data-focus-id={c.id}
            className="cork-card__menu"
            style={{ background: menuOpen ? 'var(--bg-deep)' : 'transparent', border: 'none', cursor: 'pointer', borderRadius: 'var(--r-1)', color: 'var(--ink-3)' }}
            title="Изменить статус"
            aria-label={`Изменить статус главы «${c.title || 'Без названия'}»`}
          >
            <Icon name="moremenu" size={14} />
          </button>
          {menuOpen && (
            <>
              <div style={{ position: 'fixed', inset: 0, zIndex: 'calc(var(--z-dropdown) - 1)' }} onMouseDown={() => { setMenuOpen(false); setDeleteConfirm(false); }} />
              {dropdownStyle && <div role="menu" aria-label="Статус главы" ref={focusMenu} onKeyDown={(e) => onMenuKeyDown(e, () => { setMenuOpen(false); setDeleteConfirm(false); }, menuRef.current)} style={{ ...dropdownStyle, background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-6)', padding: 4, minWidth: 148, boxShadow: 'var(--shadow-pop)' }}>
              <div style={{ font: '500 var(--fs-label) var(--font-mono)', color: 'var(--ink-4)', letterSpacing: '0.12em', textTransform: 'uppercase', padding: '4px 8px 6px' }}>Статус</div>
              {STATUS_ORDER.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="menuitemradio"
                  aria-checked={c.status === s}
                  onClick={() => { menuRef.current?.focus(); onStatusChange(c.id, s); setMenuOpen(false); }}
                  className="ctx-item"
                  style={c.status === s ? { background: 'var(--bg-deep)' } : undefined}
                >
                  <span style={{ width: 6, height: 6, borderRadius: 'var(--r-full)', background: STATUS_COLOR[s], flexShrink: 0 }} />
                  {STATUS_LABEL[s]}
                  {c.status === s && <span style={{ marginLeft: 'auto', font: '400 var(--fs-label) var(--font-mono)', color: 'var(--ink-4)' }}>✓</span>}
                </button>
              ))}
              <div style={{ height: 1, background: 'var(--border-soft)', margin: '4px 0' }} />
              {deleteConfirm ? (
                <div style={{ padding: '6px 8px' }}>
                  <div style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-3)', marginBottom: 8, lineHeight: 1.4, maxWidth: 360, overflowWrap: 'anywhere' }}>
                    {deleteChapterQuestion(c.title, demo)}
                  </div>
                  <div className="inline-confirm">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { menuRef.current?.focus(); onDeleteChapter(c.id); setMenuOpen(false); setDeleteConfirm(false); }}
                      className="btn-inline-danger"
                    >Удалить</button>
                    <button
                      type="button"
                      role="menuitem"
                      autoFocus
                      onClick={() => { setDeleteConfirm(false); setCancelled(true); }}
                      className="btn-inline-cancel"
                      style={{ background: 'var(--bg-deep)' }}
                    >Отмена</button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  autoFocus={cancelled}
                  onClick={() => setDeleteConfirm(true)}
                  className="ctx-item ctx-item--danger"
                >
                  Удалить главу
                </button>
              )}
              </div>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
