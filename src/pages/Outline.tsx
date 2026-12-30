import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useDropdownPosition } from '../lib/useDropdownPosition';
import { useErrorState } from '../lib/useErrorState';
import { ErrorBanner } from '../components/ErrorBanner';
import { motion } from 'framer-motion';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { BookNotFound } from '../components/BookNotFound';
import { failedToLoad, isBookNotFound, toUserMessage } from '../lib/errors';
import { useCreateOnMount } from '../lib/useCreateOnMount';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { dndAccessibility, sortableRoleDescription } from '../lib/dndAccessibility';
import { CSS } from '@dnd-kit/utilities';
import { Icon } from '../components/Icon';
import { SectionEmptyState } from '../components/SectionEmptyState';
import { WithMode, Sidebar } from '../components/Chrome';
import { MobileSidebarDrawer } from '../components/MobileSidebarDrawer';
import { useResponsive } from '../lib/useResponsive';
import { useAuth } from '../lib/auth';
import { wordsOfGoalLabel } from '../lib/books';
import { type ChapterMeta, type ChapterStatus } from '../lib/chapters';
import { useAllCharacters, useBook, useChapters, useChapterPovMap } from '../lib/queries';
import type { Character } from '../lib/characters';
import { useOutlineMutations } from '../lib/useOutlineMutations';
import { computeChapterRanks, getChaptersNeedingRenumber, type ChapterType, type ChapterRankInfo } from '../lib/chapterNumbering';
import { characterFill, characterInk, getCharacterColor, setPovCharacter, removePovCharacter, setPovForAllChapters, type PovEntry } from '../lib/pov';
import { characterLabel } from '../lib/characterNames';
import { plural } from '../lib/i18n';
import { quoteStart } from '../lib/displayQuote';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CharacterAvatar } from '../components/CharacterAvatar';
import { focusFirstItem, focusMenu, onMenuKeyDown } from '../lib/menuKeys';
import { returnToText, useFocusAfterDelete } from '../lib/useModalFocus';
import { deleteChapterQuestion, useDeletedChapters } from '../lib/deletedChapters';
import { TrashDialog } from '../components/TrashDialog';
import { isBookOwner } from '../lib/collaborators';

const STATUS_COLOR: Record<ChapterStatus, string> = {
  draft: 'var(--ink-4)',
  progress: 'var(--accent-2)',
  done: 'var(--ok)',
};

// Имя в меню переносится: многоточие съедало пометку в конце, по которой отличают тёзок.
const MENU_NAME: CSSProperties = { font: '400 var(--fs-sm)/1.35 var(--font-ui)', flex: 1, minWidth: 0, overflowWrap: 'anywhere' };

function BulkPovButton({
  chapters,
  characters,
  povEntries,
  onDone,
  setError,
}: {
  chapters: ChapterMeta[];
  characters: Character[];
  povEntries: PovEntry[];
  onDone: () => void;
  /** `null` — новая попытка: прошлое сообщение о сбое снять. */
  setError: (msg: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownStyle = useDropdownPosition(triggerRef, open ? 'open' : null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open]);

  // Расставленных по главам рассказчиков замена снимает, и вернуть их нечем: сначала вопрос.
  const [question, setQuestion] = useState({ characterId: '', message: '' });
  const [asking, setAsking] = useState(false);

  const applyAll = async (characterId: string) => {
    setError(null);
    await setPovForAllChapters(chapters.map((c) => c.id), characterId);
    onDone();
  };

  const handlePick = async (char: Character) => {
    const replaced = new Set(povEntries.filter((e) => e.character_id !== char.id).map((e) => e.chapter_id)).size;
    if (replaced > 0) {
      setQuestion({
        characterId: char.id,
        message: `Сделать «${quoteStart(characterLabel(char, characters), 120)}» рассказчиком всех глав?\nВ ${replaced} ${plural(replaced, 'главе', 'главах', 'главах')} сейчас указан другой, ${replaced === 1 ? 'эта отметка пропадёт' : 'эти отметки пропадут'}. Отменить замену нельзя.`,
      });
      triggerRef.current?.focus(); // сюда же вернёт фокус закрытое окно
      setOpen(false);
      setAsking(true);
      return;
    }
    setApplying(true);
    try {
      await applyAll(char.id);
      appliedRef.current = true;
      setOpen(false);
    } catch (e) {
      setError(toUserMessage(e));
    } finally {
      setApplying(false);
    }
  };

  // Пока применяем, кнопка отключена: фокус возвращаем, когда она снова доступна.
  const appliedRef = useRef(false);
  useEffect(() => {
    if (open || applying || !appliedRef.current) return;
    appliedRef.current = false;
    triggerRef.current?.focus();
  }, [open, applying]);

  if (characters.length === 0) return null;

  return (
    <div style={{ position: 'relative' }}>
      <button
        ref={triggerRef}
        type="button"
        className="btn"
        disabled={applying || chapters.length === 0}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Применить один POV ко всем главам"
      >
        {applying ? 'Применяем…' : 'POV для всех'}
      </button>

      {open && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 'calc(var(--z-dropdown) - 1)' }} onMouseDown={() => setOpen(false)} />
          {dropdownStyle && (
            <div role="menu" aria-label="Применить POV ко всем главам" ref={focusMenu} onKeyDown={(e) => onMenuKeyDown(e, () => setOpen(false), triggerRef.current)} style={{
              ...dropdownStyle,
              background: 'var(--bg-deep)', border: '1px solid var(--border-strong)',
              borderRadius: 'var(--r-2)', padding: 6, minWidth: 200, maxWidth: 280,
              boxShadow: 'var(--shadow-pop)',
            }}>
              <div style={{
                font: '500 var(--fs-tiny) var(--font-mono)', color: 'var(--ink-4)',
                letterSpacing: '0.12em', textTransform: 'uppercase',
                padding: '3px 6px 7px', borderBottom: '1px solid var(--border-soft)',
                marginBottom: 4,
              }}>
                Применить POV ко всем главам
              </div>
              <div style={{ overflowY: 'auto', maxHeight: 240 }}>
              {characters.map((char) => {
                const color = getCharacterColor(char.position);
                const displayName = characterLabel(char, characters);
                return (
                  <button
                    key={char.id}
                    type="button"
                    role="menuitem"
                    onClick={() => void handlePick(char)}
                    className="ctx-item"
                    style={{ padding: '5px 6px', borderRadius: 5, gap: 7 }}
                  >
                    <CharacterAvatar name={char.name} color={color} />
                    <span style={{ ...MENU_NAME, color: 'var(--ink-2)' }}>
                      {displayName}
                    </span>
                  </button>
                );
              })}
              </div>
            </div>
          )}
        </>
      )}
      <ConfirmDialog
        open={asking}
        message={question.message}
        confirmLabel="Заменить"
        onConfirm={async () => { await applyAll(question.characterId); setAsking(false); }}
        onCancel={() => setAsking(false)}
      />
    </div>
  );
}

type CharactersState = 'loading' | 'failed' | 'ready';

interface PovBadgeProps {
  bookId: string;
  chapterId: string;
  povEntries: Array<{ character_id: string; character_name: string; character_index: number }>;
  allCharacters: Character[];
  charactersState: CharactersState;
  /** Промис — «свежий список пришёл». */
  onChanged: () => void | Promise<unknown>;
  /** `null` — новая попытка: прошлое сообщение о сбое снять. */
  setError: (msg: string | null) => void;
  /** На мобиле — только аватар-кружок, без имени; тап открывает дропдаун. */
  compact?: boolean;
}

// На телефоне кнопка 44×44, а кружок внутри прежний: рядом ссылка на главу, и промах открывал её вместо меню.
const COMPACT_TRIGGER: CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  height: 44, padding: '0 11px', margin: -11,
  background: 'transparent', border: 'none', cursor: 'pointer', flexShrink: 0,
};

function PovBadge({ bookId, chapterId, povEntries: savedEntries, allCharacters, charactersState, onChanged, setError, compact = false }: PovBadgeProps) {
  const [open, setOpen] = useState(false);
  // Выбранное видно сразу, а кнопка ждёт ответа: щелчок по другому имени «вдогонку» давал главе второго рассказчика.
  const [pending, setPending] = useState<PovBadgeProps['povEntries'] | null>(null);
  const povEntries = pending ?? savedEntries;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownStyle = useDropdownPosition(triggerRef, open ? 'open' : null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open]);

  const change = async (next: PovBadgeProps['povEntries'], save: () => Promise<void>) => {
    // Пункт исчезнет вместе с фокусом: возвращаем его на кнопку. Зажатый Enter меню снова не откроет.
    if (triggerRef.current) returnToText(triggerRef.current);
    setOpen(false);
    setPending(next);
    setError(null);
    try {
      await save();
      await onChanged();
    } catch (e) {
      setError(toUserMessage(e));
    } finally {
      setPending(null);
    }
  };

  const handleSet = (char: Character) => change(
    [...povEntries, { character_id: char.id, character_name: char.name, character_index: char.position }],
    () => setPovCharacter(chapterId, char.id),
  );
  const handleRemove = (char: Character) => change(
    povEntries.filter((e) => e.character_id !== char.id),
    () => removePovCharacter(chapterId, char.id),
  );

  return (
    <div style={{ position: 'relative', flexShrink: 0, opacity: pending ? 0.6 : undefined }}>
      {povEntries.length === 0 ? (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => { if (!pending) setOpen((v) => !v); }}
          aria-disabled={pending !== null}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Добавить POV-персонажа"
          className={compact ? undefined : 'pov-pill pov-trigger'}
          style={compact ? COMPACT_TRIGGER : {
            display: 'flex', alignItems: 'center',
            height: 22, padding: '0 8px', borderRadius: 'var(--r-full)',
            border: '1px dashed var(--border)',
            font: '500 var(--fs-label) var(--font-mono)',
            color: 'var(--ink-4)', letterSpacing: '0.08em',
            whiteSpace: 'nowrap',
          }}
        >
          {compact ? (
            <span className="pov-pill" style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              width: 22, height: 22, borderRadius: 'var(--r-full)', border: '1px dashed var(--border)',
              font: '500 var(--fs-sm) var(--font-mono)', color: 'var(--ink-4)',
            }}>+</span>
          ) : '+ POV'}
        </button>
      ) : povEntries.length === 1 ? (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => { if (!pending) setOpen((v) => !v); }}
          aria-disabled={pending !== null}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`POV: ${povEntries[0].character_name}`}
          className={compact ? undefined : 'pov-trigger'}
          style={compact ? COMPACT_TRIGGER : {
            display: 'flex', alignItems: 'center', gap: 5,
            height: 22, padding: '0 8px 0 4px', borderRadius: 'var(--r-full)',
            border: `1px solid ${getCharacterColor(povEntries[0].character_index)}`,
            background: `color-mix(in oklch, ${getCharacterColor(povEntries[0].character_index)} 14%, transparent)`,
            cursor: 'pointer', maxWidth: 140, minWidth: 0,
          }}
        >
          <CharacterAvatar name={povEntries[0].character_name} color={getCharacterColor(povEntries[0].character_index)} size={compact ? 22 : 16} />
          {!compact && (
            <span style={{
              font: '500 var(--fs-label) var(--font-mono)', letterSpacing: '0.03em',
              color: characterInk(getCharacterColor(povEntries[0].character_index)),
              overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', minWidth: 0,
            }}>
              {povEntries[0].character_name}
            </span>
          )}
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => { if (!pending) setOpen((v) => !v); }}
          aria-disabled={pending !== null}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`POV: ${povEntries.map(e => e.character_name).join(', ')}`}
          className={compact ? undefined : 'pov-pill pov-trigger'}
          style={compact ? COMPACT_TRIGGER : {
            display: 'flex', alignItems: 'center', gap: 5,
            height: 22, padding: '0 8px 0 4px', borderRadius: 'var(--r-full)',
            border: '1px solid var(--border)',
          }}
        >
          <div style={{ display: 'flex' }}>
            {povEntries.slice(0, 3).map((e, idx) => (
              <span key={e.character_id} style={{
                width: compact ? 22 : 18, height: compact ? 22 : 18, borderRadius: '50%',
                background: characterFill(getCharacterColor(e.character_index)),
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: compact ? 10 : 8, color: 'var(--on-accent)', fontWeight: 600, flexShrink: 0,
                marginLeft: idx > 0 ? -5 : 0,
                border: '2px solid var(--bg-deep)',
              }}>
                {e.character_name[0]?.toUpperCase() ?? '?'}
              </span>
            ))}
          </div>
          {!compact && (
            <span style={{ font: '500 var(--fs-label) var(--font-mono)', color: 'var(--ink-3)' }}>
              {povEntries.length} POV
            </span>
          )}
        </button>
      )}

      {open && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 'calc(var(--z-dropdown) - 1)' }} onMouseDown={() => setOpen(false)} />
          {dropdownStyle && <div role="menu" aria-label="POV персонаж" ref={focusMenu} onKeyDown={(e) => onMenuKeyDown(e, () => setOpen(false), triggerRef.current)} style={{
            ...dropdownStyle,
            background: 'var(--bg-deep)', border: '1px solid var(--border-strong)',
            borderRadius: 'var(--r-2)', padding: 6, minWidth: 180, maxWidth: 240,
            boxShadow: 'var(--shadow-pop)',
          }}>
          <div style={{
            font: '500 var(--fs-tiny) var(--font-mono)', color: 'var(--ink-4)',
            letterSpacing: '0.12em', textTransform: 'uppercase',
            padding: '3px 6px 7px', borderBottom: '1px solid var(--border-soft)',
            marginBottom: 4,
          }}>
            POV персонаж
          </div>
          <div style={{ overflowY: 'auto', maxHeight: 240 }}>
          {allCharacters.length === 0 && (
            <p style={{ margin: 0, padding: '5px 6px', font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-3)' }}>
              {charactersState === 'ready' ? 'В книге пока нет персонажей'
                : charactersState === 'failed' ? 'Персонажи не загрузились' : 'Загружаем…'}
            </p>
          )}
          {allCharacters.length === 0 && charactersState === 'ready' && (
            <Link to={`/books/${bookId}/characters?create=true`} role="menuitem" className="ctx-item tl-touch-target" style={{ justifyContent: 'flex-start', textDecoration: 'none' }}>
              <Icon name="plus" size={12} />Создать персонажа
            </Link>
          )}
          {allCharacters.map((char) => {
            const isPov = povEntries.some((e) => e.character_id === char.id);
            const color = getCharacterColor(char.position);
            const displayName = characterLabel(char, allCharacters);
            return (
              <button
                key={char.id}
                type="button"
                role="menuitemcheckbox"
                aria-checked={isPov}
                onClick={() => void (isPov ? handleRemove(char) : handleSet(char))}
                className="ctx-item"
                style={{
                  padding: '5px 6px', borderRadius: 5, gap: 7,
                  ...(isPov ? { background: `color-mix(in oklch, ${color} 12%, transparent)` } : {}),
                }}
              >
                <CharacterAvatar name={char.name} color={color} />
                <span style={{ ...MENU_NAME, color: isPov ? characterInk(color) : 'var(--ink-2)' }}>
                  {displayName}
                </span>
                {isPov && (
                  <span style={{ font: '400 var(--fs-label) var(--font-ui)', color: 'var(--ink-4)' }}>✕</span>
                )}
              </button>
            );
          })}
          </div>
          </div>}
        </>
      )}
    </div>
  );
}

interface RowProps {
  chapter: ChapterMeta;
  index: number;
  bookId: string;
  menuFor: string | null;
  setMenuFor: (id: string | null) => void;
  deleteConfirmFor: string | null;
  setDeleteConfirmFor: (id: string | null) => void;
  onDelete: (id: string) => void;
  menuRef: React.RefObject<HTMLButtonElement>;
  menuDropdownStyle: CSSProperties | null;
  renameFor: string | null;
  setRenameFor: (id: string | null) => void;
  onRename: (id: string, title: string) => void;
  maxWords: number;
  /** `null` — рассказчики ещё не пришли: «+ POV» показывать рано. */
  povEntries: Array<{ character_id: string; character_name: string; character_index: number }> | null;
  allCharacters: Character[];
  charactersState: CharactersState;
  onPovChanged: () => void | Promise<unknown>;
  /** `null` — новая попытка: прошлое сообщение о сбое снять. */
  setError: (msg: string | null) => void;
  compact: boolean;
  /** Объём и статус под названием: телефон и планшет. */
  stacked: boolean;
  rankInfo: ChapterRankInfo;
  onTypeChange: (chapterId: string, type: ChapterType) => void;
}


function SortableChapterRow({
  chapter: c,
  index: _i,
  bookId,
  menuFor,
  setMenuFor,
  deleteConfirmFor,
  setDeleteConfirmFor,
  onDelete,
  menuRef,
  menuDropdownStyle,
  renameFor,
  setRenameFor,
  onRename,
  maxWords,
  povEntries,
  allCharacters,
  charactersState,
  onPovChanged,
  setError,
  compact,
  stacked,
  rankInfo,
  onTypeChange,
}: RowProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: c.id, attributes: sortableRoleDescription, data: { label: c.title || 'Без названия' } });
  const renameInputRef = useRef<HTMLInputElement>(null);
  const [renameValue, setRenameValue] = useState('');
  const pct = c.words > 0 ? Math.round((c.words / maxWords) * 100) : 0;

  useEffect(() => {
    if (renameFor === c.id) {
      setRenameValue(c.title);
      // стандарт не обещает, что select() переведёт фокус сам
      setTimeout(() => { renameInputRef.current?.focus(); renameInputRef.current?.select(); }, 0);
    }
  }, [renameFor, c.id, c.title]);

  const commitRename = () => {
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== c.title) onRename(c.id, trimmed);
    setRenameFor(null);
  };

  const isRenaming = renameFor === c.id;

  // Поле названия исчезает вместе с фокусом: после Enter и Esc возвращаем его на «Действия».
  const renamedByKeyRef = useRef(false);
  useEffect(() => {
    if (isRenaming || !renamedByKeyRef.current) return;
    renamedByKeyRef.current = false;
    document.querySelector<HTMLElement>(`[data-focus-id="${c.id}"]`)?.focus();
  }, [isRenaming, c.id]);

  const volume = (
    <span style={{ font: '400 var(--fs-meta) var(--font-mono)', color: 'var(--ink-3)', marginTop: stacked ? 0 : 4, flexShrink: 0, whiteSpace: 'nowrap' }}>
      {c.words.toLocaleString('ru')} сл
    </span>
  );
  const status = (
    <span
      aria-label={c.status === 'done' ? 'Готово' : c.status === 'progress' ? 'В работе' : 'Черновик'}
      style={{ width: 6, height: 6, borderRadius: 'var(--r-full)', marginTop: stacked ? 0 : 8, background: STATUS_COLOR[c.status] }}
    />
  );

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.45 : 1,
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        borderRadius: 'var(--r-2)',
      }}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          width: 28, height: 44, flexShrink: 0,
          background: 'transparent', border: 'none',
          cursor: isDragging ? 'grabbing' : 'grab',
          color: 'var(--ink-4)', padding: 0,
          touchAction: 'none',
        }}
        title="Перетащить"
        aria-label={`Перетащить «${c.title || 'Без названия'}»`}
      >
        <Icon name="drag" size={12} />
      </button>

      {isRenaming ? (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 14, padding: '8px 40px 8px 0' }}>
          <span style={{ font: '500 var(--fs-sm) var(--font-mono)', color: 'var(--accent)', letterSpacing: '0.04em', minWidth: 28 }}>
            {rankInfo.displayNumber}
          </span>
          <input
            ref={renameInputRef}
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== 'Escape') return;
              e.preventDefault(); // иначе этот же Enter нажмёт кнопку, на которую вернётся фокус
              renamedByKeyRef.current = true;
              if (e.key === 'Enter') commitRename();
              else setRenameFor(null);
            }}
            aria-label="Название главы"
            style={{
              flex: 1, font: '500 var(--fs-lg) var(--font-serif)', color: 'var(--ink)',
              background: 'var(--bg-deep)', border: '1px solid var(--accent)',
              borderRadius: 'var(--r-1)', padding: '2px 6px', outline: 'none',
            }}
          />
        </div>
      ) : (
        <Link
          to={`/books/${bookId}/editor?chapter=${c.id}`}
          style={{
            flex: 1, minWidth: 0, display: 'flex', alignItems: 'flex-start', gap: compact ? 8 : 14,
            padding: compact ? '12px 0' : '12px 8px 12px 0', borderRadius: 'var(--r-2)', textDecoration: 'none',
          }}
        >
          <span style={{ font: '500 var(--fs-sm) var(--font-mono)', color: c.status === 'draft' ? 'var(--ink-4)' : 'var(--accent)', letterSpacing: '0.04em', marginTop: 3, minWidth: 28 }}>
            {rankInfo.displayNumber}
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ font: '500 var(--fs-lg) var(--font-serif)', color: c.status === 'draft' ? 'var(--ink-3)' : 'var(--ink)', overflow: 'hidden', ...(stacked ? { overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' } : { whiteSpace: 'nowrap', textOverflow: 'ellipsis' }) }}>
              {c.title || 'Без названия'}
            </div>
            {pct > 0 && (
              <div style={{ position: 'relative', height: 2, marginTop: 5, borderRadius: 1 }}>
                <div style={{ position: 'absolute', inset: 0, background: 'var(--accent)', borderRadius: 1, opacity: 0.35 }} />
                <div style={{ position: 'absolute', left: 0, top: 0, height: '100%', width: '100%', background: 'var(--accent)', borderRadius: 1, opacity: 0.7, transform: `scaleX(${pct / 100})`, transformOrigin: 'left', transition: 'transform 0.3s ease' }} />
              </div>
            )}
            {/* Рядом с названием они оставляли ему около 60 px: «Глава,…», «Возвр…» (на планшете — у глав с POV). */}
            {stacked && <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 5 }}>{volume}{status}</div>}
          </div>
          {!stacked && volume}
          {!stacked && status}
        </Link>
      )}

      <div className="outline-pov">
        {povEntries ? (
          <PovBadge
            bookId={bookId}
            chapterId={c.id}
            povEntries={povEntries}
            allCharacters={allCharacters}
            charactersState={charactersState}
            onChanged={onPovChanged}
            setError={setError}
            compact={compact}
          />
        ) : <span aria-hidden="true" style={{ display: 'block', width: compact ? 22 : 54, height: 22 }} />}
      </div>

      <div
        style={{ position: 'absolute', right: 8, top: 0, bottom: 0, display: 'flex', alignItems: 'center' }}
      >
        <button
          ref={menuFor === c.id ? menuRef : null}
          type="button"
          onClick={() => setMenuFor(menuFor === c.id ? null : c.id)}
          className="outline-menu-btn"
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: menuFor === c.id ? 'var(--bg-deep)' : 'transparent',
            border: 'none', cursor: 'pointer', borderRadius: 'var(--r-1)', color: 'var(--ink-3)',
          }}
          title="Действия"
          aria-label="Действия"
          aria-haspopup="menu"
          aria-expanded={menuFor === c.id}
          data-focus-id={c.id}
        >
          <Icon name="moremenu" size={14} />
        </button>

        {menuFor === c.id && (
          <div style={{ position: 'fixed', inset: 0, zIndex: 'calc(var(--z-dropdown) - 1)' }} onMouseDown={() => setMenuFor(null)} />
        )}
        {menuFor === c.id && menuDropdownStyle && (
          <div
            // Пункты сменились вопросом или вернулись: фокус ставится заново.
            key={deleteConfirmFor === c.id ? 'confirm' : 'actions'}
            role="menu"
            aria-label="Действия с главой"
            ref={focusFirstItem}
            onKeyDown={(e) => onMenuKeyDown(e, () => setMenuFor(null), menuRef.current)}
            style={{
            ...menuDropdownStyle,
            background: 'var(--bg-deep)', border: '1px solid var(--border-strong)',
            borderRadius: 'var(--r-6)', padding: 4, minWidth: 160,
            boxShadow: 'var(--shadow-pop)',
            overscrollBehavior: 'contain',
          }}>
            {deleteConfirmFor === c.id ? (
              <div style={{ padding: '6px 8px' }}>
                <div style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-3)', marginBottom: 8, lineHeight: 1.4, maxWidth: 360, overflowWrap: 'anywhere' }}>
                  {deleteChapterQuestion(c.title)}
                </div>
                <div className="inline-confirm">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void onDelete(c.id)}
                    className="btn-inline-danger"
                  >Удалить</button>
                  <button
                    type="button"
                    role="menuitem"
                    autoFocus
                    onClick={() => setDeleteConfirmFor(null)}
                    className="btn-inline-cancel"
                    style={{ background: 'var(--surface)' }}
                  >Отмена</button>
                </div>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setRenameFor(c.id); setMenuFor(null); }}
                  className="ctx-item"
                >
                  Переименовать
                </button>
                <div style={{ height: 1, background: 'var(--border-soft)', margin: '4px 0' }} />
                <div style={{ font: '500 var(--fs-label) var(--font-mono)', color: 'var(--ink-4)', letterSpacing: '0.12em', textTransform: 'uppercase', padding: '4px 8px 6px' }}>
                  Тип главы
                </div>
                {(
                  [
                    { type: 'regular', label: 'Обычная глава' },
                    { type: 'prologue', label: 'Пролог' },
                    { type: 'epilogue', label: 'Эпилог' },
                    { type: 'interlude', label: 'Интерлюдия' },
                    { type: 'special', label: 'Без номера' },
                  ] as const
                ).map((t) => {
                  const isCurrent = rankInfo.type === t.type;
                  return (
                    <button
                      key={t.type}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isCurrent}
                      onClick={() => {
                        onTypeChange(c.id, t.type);
                        menuRef.current?.focus();
                        setMenuFor(null);
                      }}
                      className="ctx-item"
                      style={isCurrent ? { background: 'var(--bg-deep)' } : undefined}
                    >
                      {t.label}
                      {isCurrent && <span style={{ marginLeft: 'auto', font: '400 var(--fs-label) var(--font-mono)', color: 'var(--ink-4)' }}>✓</span>}
                    </button>
                  );
                })}
                <div style={{ height: 1, background: 'var(--border-soft)', margin: '4px 0' }} />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setDeleteConfirmFor(c.id)}
                  className="ctx-item ctx-item--danger"
                >
                  Удалить главу
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function Outline() {
  const { id: bookId } = useParams<{ id: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data: book, error: bookError } = useBook(bookId);
  const { data: chapters, error: chaptersError, refetch: refetchChapters } = useChapters(bookId);
  const { data: charactersData, error: charactersError, fetchStatus: charactersFetch } = useAllCharacters(bookId);
  const characters = charactersData ?? [];
  // «Персонажей нет» говорим, только когда список пришёл
  const charactersState: CharactersState = charactersData ? 'ready'
    : charactersError || charactersFetch === 'paused' ? 'failed' : 'loading';
  // Рассказчик добавляется к прежним: «+ POV» до ответа сервера дал бы главе второго.
  const povQuery = useChapterPovMap(bookId);
  const { data: povEntries, isFetching: povFetching, refetch: refetchPov } = povQuery;
  const povFailed = failedToLoad(povQuery);
  const { data: trash } = useDeletedChapters(bookId);
  const [trashOpen, setTrashOpen] = useState(false);

  const { error, setError, clearError, clearFailure } = useErrorState();
  const { onCreate, onDelete, onRename, onDragEnd, onPovChanged, onRenumber, onTypeChange, reportFailure } = useOutlineMutations({
    bookId, userId: user?.id, chapters, navigate, setError, clearFailure,
  });
  const { isMobile, isTablet } = useResponsive();
  const [sbOpen, setSbOpen] = useState(false);
  const [renumbering, setRenumbering] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [deleteConfirmFor, setDeleteConfirmFor] = useState<string | null>(null);
  const [renameFor, setRenameFor] = useState<string | null>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const menuDropdownStyle = useDropdownPosition(menuRef, menuFor, { estimatedHeight: 360 });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    if (!menuFor) setDeleteConfirmFor(null);
  }, [menuFor]);

  const maxWords = useMemo(
    () => Math.max(...(chapters ?? []).map((c) => c.words), 1),
    [chapters],
  );

  const chapterRanks = useMemo(() => computeChapterRanks(chapters ?? []), [chapters]);

  const needsRenumber = useMemo(() => {
    if (!chapters || chapters.length === 0) return false;
    return getChaptersNeedingRenumber(chapters).length > 0;
  }, [chapters]);

  const totals = useMemo(() => {
    if (!chapters) return { count: 0, words: 0, done: 0, progress: 0, draft: 0 };
    return chapters.reduce(
      (acc, c) => {
        acc.count += 1;
        acc.words += c.words;
        acc[c.status] += 1;
        return acc;
      },
      { count: 0, words: 0, done: 0, progress: 0, draft: 0 },
    );
  }, [chapters]);

  const createBtnRef = useRef<HTMLButtonElement>(null);
  const focusAfterDelete = useFocusAfterDelete(chapters, createBtnRef);
  const handleDelete = async (id: string) => {
    focusAfterDelete(id, chapters ?? []);
    setMenuFor(null);
    setDeleteConfirmFor(null);
    await onDelete(id);
  };

  useCreateOnMount(() => void onCreate());

  if (!user) return null;

  if (isBookNotFound(bookError)) return <BookNotFound />;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }} style={{ height: '100%' }}>
    <WithMode>
      <div className="as as-app as-app--no-right">
        {!isMobile && (
          <Sidebar book={book} subtitle={chapters ? `структура · ${wordsOfGoalLabel(totals.words, book?.goal)}` : 'структура'}>
            <div className="sb-tabs">
              <button className="sb-tab sb-tab--on" aria-current="true">Структура</button>
              <button className="sb-tab" onClick={() => bookId && navigate(`/books/${bookId}/corkboard`)}>Доска</button>
            </div>
            <div style={{ padding: '18px 18px 14px', color: 'var(--ink-3)', fontSize: 'var(--fs-sm)' }}>
              Дерево структуры показывает книгу целиком. Перетащите главы, чтобы изменить порядок.
            </div>
            <div style={{ padding: '4px 14px 0', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <button className="btn" onClick={() => void onCreate()}><Icon name="plus" size={13} /> Новая глава</button>
            </div>
          </Sidebar>
        )}

        <main className="workspace-main">
          <div className="tb workspace-toolbar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {isMobile && (
                <button type="button" className="tb-btn" onClick={() => setSbOpen(true)} title="Навигация" aria-label="Навигация" style={{ flexShrink: 0 }}>
                  <Icon name="panel" size={16} />
                </button>
              )}
              <span style={{ font: '500 var(--fs-ui) var(--font-ui)', color: 'var(--ink)' }}>Структура</span>
              {!isMobile && chapters && <span className="chip">{totals.count} {plural(totals.count, 'глава', 'главы', 'глав')} · {totals.words.toLocaleString('ru')} сл</span>}
            </div>
            <div className="workspace-toolbar__actions">
              {!isMobile && chapters && chapters.length > 0 && characters.length > 0 && povEntries && (
                <BulkPovButton
                  chapters={chapters}
                  characters={characters}
                  povEntries={povEntries}
                  onDone={onPovChanged}
                  setError={reportFailure}
                />
              )}
              {needsRenumber && (
                <button
                  type="button"
                  className="btn"
                  disabled={renumbering}
                  onClick={() => {
                    setRenumbering(true);
                    void onRenumber().finally(() => setRenumbering(false));
                  }}
                  title="Перенумеровать главы — исправить пропуски в нумерации «Глава N»"
                  aria-label="Перенумеровать главы"
                >
                  <Icon name="olist" size={14} />
                  {!isMobile && (renumbering ? ' Обновляем…' : ' Перенумеровать')}
                </button>
              )}
              <button type="button" className="btn" onClick={() => setTrashOpen(true)} title="Корзина удалённых глав" aria-label="Корзина">
                <Icon name="trash" size={14} />
                {!isMobile && ' Корзина'}
                {!!trash?.length && <span className="trash-count">{trash.length}</span>}
              </button>
              <button ref={createBtnRef} className="btn" onClick={() => void onCreate()} aria-label="Новая глава">
                <Icon name="plus" size={14} />
                {!isMobile && ' Новая глава'}
              </button>
            </div>
          </div>

          {error && <ErrorBanner message={error} onDismiss={clearError} style={{ margin: '8px 24px 0', flexShrink: 0 }} />}

          {!chapters && chaptersError ? (
            <SectionEmptyState title="Главы не загрузились." description={toUserMessage(chaptersError, 'Сервер не ответил. Попробуйте ещё раз.')}>
              <button className="btn btn--primary" onClick={() => void refetchChapters()}>Повторить</button>
            </SectionEmptyState>
          ) : chapters?.length === 0 ? (
            <SectionEmptyState
              icon="tree"
              title="Глав пока нет."
              description="Создайте первую главу — структура книги начнёт собираться отсюда."
            >
              <button className="btn btn--primary" onClick={() => void onCreate()}>
                <Icon name="plus" size={13} /> Новая глава
              </button>
            </SectionEmptyState>
          ) : (
            <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: isMobile ? '16px 16px 28px' : '28px 40px' }}>
              {!chapters && <div style={{ color: 'var(--ink-3)' }}>Загрузка…</div>}

              {chapters && (
                <div>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 14, marginBottom: 14, paddingBottom: 10, borderBottom: '1px solid var(--border-soft)' }}>
                    <h2 style={{ font: '600 var(--fs-headline) var(--font-serif)', letterSpacing: '-0.01em' }}>Главы</h2>
                    <span style={{ flex: 1 }} />
                    <span style={{ font: '400 var(--fs-meta) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.06em' }}>
                      {totals.done} готово · {totals.progress} в работе · {totals.draft} {plural(totals.draft, 'черновик', 'черновика', 'черновиков')}
                    </span>
                  </div>

                  {povFailed && (
                    <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10, fontSize: 'var(--fs-sm)', color: 'var(--ink-2)' }}>
                      <span>Рассказчики глав (POV) не загрузились, но они на месте.</span>
                      <button type="button" className="btn" disabled={povFetching} onClick={() => void refetchPov()}>
                        {povFetching ? 'Загружаем…' : 'Повторить'}
                      </button>
                    </div>
                  )}

                  <DndContext accessibility={dndAccessibility} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                    <SortableContext items={chapters.map((c) => c.id)} strategy={verticalListSortingStrategy}>
                      {chapters.map((c, i) => (
                        <SortableChapterRow
                          key={c.id}
                          chapter={c}
                          index={i}
                          bookId={bookId!}
                          menuFor={menuFor}
                          setMenuFor={setMenuFor}
                          deleteConfirmFor={deleteConfirmFor}
                          setDeleteConfirmFor={setDeleteConfirmFor}
                          onDelete={handleDelete}
                          menuRef={menuRef}
                          menuDropdownStyle={menuDropdownStyle}
                          renameFor={renameFor}
                          setRenameFor={setRenameFor}
                          onRename={onRename}
                          maxWords={maxWords}
                          povEntries={povEntries?.filter((e) => e.chapter_id === c.id) ?? null}
                          allCharacters={characters}
                          charactersState={charactersState}
                          onPovChanged={onPovChanged}
                          setError={reportFailure}
                          compact={isMobile}
                          stacked={isTablet}
                          rankInfo={chapterRanks.get(c.id) ?? { id: c.id, type: 'regular', regularNumber: i + 1, displayNumber: String(i + 1).padStart(2, '0'), badgeLabel: `ГЛ. ${String(i + 1).padStart(2, '0')}`, tocNumber: `${i + 1}.` }}
                          onTypeChange={onTypeChange}
                        />
                      ))}
                    </SortableContext>
                  </DndContext>
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      <MobileSidebarDrawer
        open={sbOpen}
        onClose={() => setSbOpen(false)}
        book={book}
        subtitle={chapters ? `структура · ${wordsOfGoalLabel(totals.words, book?.goal)}` : 'структура'}
      >
        <div className="sb-tabs">
          <button className="sb-tab sb-tab--on" aria-current="true">Структура</button>
          <button className="sb-tab" onClick={() => { setSbOpen(false); if (bookId) navigate(`/books/${bookId}/corkboard`); }}>Доска</button>
        </div>
        <div style={{ padding: '4px 14px 0', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <button className="btn" onClick={() => { onCreate(); setSbOpen(false); }}><Icon name="plus" size={13} /> Новая глава</button>
        </div>
      </MobileSidebarDrawer>
      {bookId && (
        <TrashDialog bookId={bookId} open={trashOpen} onClose={() => setTrashOpen(false)} canPurge={isBookOwner(book, user.id)} chapters={chapters} chaptersError={Boolean(chaptersError)} />
      )}
    </WithMode>
    </motion.div>
  );
}
