import { useState, useRef, useEffect, useCallback } from 'react';
import { pluralDays, plural } from '../lib/i18n';
import { READING_WPM } from '../lib/chapters';
import { useResponsive } from '../lib/useResponsive';
import { useDropdownPosition } from '../lib/useDropdownPosition';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import { keepTypingFocus, returnToText, typingCursor } from '../lib/useModalFocus';
import { AmbientSoundControl } from './AmbientSoundControl';
import { ShareProgressModal } from './ShareProgressModal';
import { EDITOR_FONTS, getStoredEditorFont, applyEditorFont, EDITOR_FONT_EVENT, type EditorFontId } from '../lib/editorFont';
import type { SaveState } from '../lib/chapters';

/** До 99 999 слов в день: длиннее — опечатка, а слишком большое число база не принимает. */
const GOAL_DIGITS = 5;

interface StatusBarProps {
  words?: number;
  /** undefined — текст главы ещё не пришёл. */
  chars?: number;
  savedAt?: string;
  statusLabel?: string;
  saveState?: SaveState;
  /** null — статистика ещё не пришла; undefined — блока нет. */
  todayWords?: number | null;
  goalWords?: number;
  streak?: number;
  bookTitle?: string;
  totalWords?: number;
  onGoalChange?: (goal: number) => void;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
}

export function StatusBar({ words = 0, chars, savedAt = '', statusLabel, saveState, todayWords, goalWords = 1000, streak, bookTitle, totalWords, onGoalChange, focusMode, onToggleFocusMode }: StatusBarProps) {
  const [shareOpen, setShareOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalInput, setGoalInput] = useState('');
  const goalRef = useRef<HTMLSpanElement>(null);
  const returnToGoal = useRef(false);
  const cursorRef = useRef<HTMLElement | null>(null);
  // Поле цели исчезает вместе с фокусом: после Enter и Escape вернуть его в текст, если автор печатал, иначе на саму цель.
  // После щелчка мимо не трогать — автор уже ушёл в текст.
  useEffect(() => {
    if (editingGoal || !returnToGoal.current) return;
    returnToGoal.current = false;
    if (cursorRef.current?.isConnected) returnToText(cursorRef.current);
    else goalRef.current?.focus();
  }, [editingGoal]);
  const { isNarrow, isMobile } = useResponsive();

  const barRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const checkOverflow = useCallback(() => {
    const el = barRef.current;
    if (el) setOverflowing(el.scrollWidth > el.clientWidth + 1);
  }, []);
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    checkOverflow();
    const ro = new ResizeObserver(checkOverflow);
    ro.observe(el);
    return () => ro.disconnect();
  }, [checkOverflow]);
  // Ререндер бара всегда сопровождается сменой отображаемого текста
  // (слова/знаки/цель/сегодня) — дешёвая проверка после каждого коммита
  // ловит content-driven overflow, который ResizeObserver не видит
  // (сам .status не меняет размер, меняется только scrollWidth).
  useEffect(() => {
    checkOverflow();
  });

  const fontWrapperRef = useRef<HTMLDivElement>(null);
  const [fontOpen, setFontOpen] = useState(false);
  // .status прокручивается по X (overflow) — absolute-попап внутри него обрезается.
  const fontPopupPos = useDropdownPosition(fontWrapperRef, fontOpen ? 'font' : null);
  const [activeFont, setActiveFont] = useState<EditorFontId>(getStoredEditorFont);

  useEffect(() => {
    if (!fontOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (fontWrapperRef.current && !fontWrapperRef.current.contains(e.target as Node)) {
        setFontOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [fontOpen]);

  useEscapeToClose(fontOpen, () => {
    setFontOpen(false);
    if (!typingCursor(null)) fontWrapperRef.current?.querySelector('button')?.focus();
  });

  useEffect(() => {
    const handler = (e: Event) => setActiveFont((e as CustomEvent<EditorFontId>).detail);
    window.addEventListener(EDITOR_FONT_EVENT, handler);
    return () => window.removeEventListener(EDITOR_FONT_EVENT, handler);
  }, []);

  function editGoal() {
    cursorRef.current = typingCursor(barRef.current);
    setGoalInput(String(goalWords));
    setEditingGoal(true);
  }

  function commitGoal() {
    const n = parseInt(goalInput, 10);
    if (n > 0) onGoalChange?.(n);
    setEditingGoal(false);
  }

  // На телефоне подпись о несохранённом тексте и цель дня рядом не помещаются: о тексте знать важнее.
  const showGoal = todayWords !== undefined && (editingGoal || !isNarrow || (saveState !== 'error' && saveState !== 'offline'));

  return (
    <div style={{ position: 'relative', flexShrink: 0 }}>
    <div className="status" ref={barRef} onMouseDown={keepTypingFocus}>
      <span><span className="status-dot" style={{ display: 'inline-block', marginRight: 6, verticalAlign: 'middle', background: saveState === 'error' ? 'var(--danger)' : saveState === 'offline' ? 'var(--warn)' : saveState === 'saving' ? 'var(--accent-2)' : 'var(--ok)' }} />{statusLabel ?? (savedAt ? `Сохранено · ${savedAt}` : 'Сохранение…')}</span>
      {!isNarrow && (
        <>
          <span className="status__words status__dot">·</span>
          <span className="status__words">Слов: {words.toLocaleString('ru')}</span>
          <span className="status__chars status__dot">·</span>
          <span className="status__chars">Знаков: {chars?.toLocaleString('ru') ?? '—'}</span>
          <span className="status__reading status__dot">·</span>
          <span className="status__reading">{words < READING_WPM ? '< 1 мин чтения' : `~${Math.round(words / READING_WPM)} мин чтения`}</span>
        </>
      )}
      <span style={{ flex: 1 }} />
      {showGoal && (
        <>
          {editingGoal ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
              <span>сегодня {isMobile ? '' : '· '}{todayWords?.toLocaleString('ru') ?? '—'}/</span>
              <input
                className="status__goal-input"
                autoFocus
                aria-label="Дневная цель, слов"
                value={goalInput}
                onChange={(e) => setGoalInput(e.target.value.replace(/\D/g, '').slice(0, GOAL_DIGITS))}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== 'Escape') return;
                  e.preventDefault(); // фокус уже в тексте: Enter добавил бы туда абзац
                  returnToGoal.current = true;
                  if (e.key === 'Enter') commitGoal();
                  else setEditingGoal(false);
                }}
                onBlur={commitGoal}
                style={{
                  width: 'max(52px, calc(5ch + 12px))', font: 'inherit', fontSize: 'inherit', color: 'inherit',
                  background: 'var(--surface)', border: '1px solid var(--border-input)', borderRadius: 'var(--r-1)',
                  padding: '0 4px', outline: 'none', textAlign: 'right',
                }}
              />
              {!isMobile && <span> {plural(parseInt(goalInput, 10) || 0, 'слово', 'слова', 'слов')}</span>}
            </span>
          ) : (
            <span
              ref={goalRef}
              className="status__goal"
              role="button"
              tabIndex={0}
              aria-label={`Дневная цель: ${goalWords.toLocaleString('ru')} ${plural(goalWords, 'слово', 'слова', 'слов')}. Нажмите, чтобы изменить`}
              title="Нажмите, чтобы изменить цель"
              onClick={editGoal}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!e.repeat) editGoal(); } }}
            >
              {isMobile
                ? `сегодня ${todayWords?.toLocaleString('ru') ?? '—'}/${goalWords.toLocaleString('ru')}`
                : `сегодня · ${todayWords?.toLocaleString('ru') ?? '—'}/${goalWords.toLocaleString('ru')} ${plural(goalWords, 'слово', 'слова', 'слов')}`}
            </span>
          )}
          {streak !== undefined && streak > 0 && (
            <>
              {!isNarrow && <span className="status__streak status__dot">·</span>}
              <span className="status__streak" style={{ color: 'var(--accent-2)' }}>серия {streak} {pluralDays(streak)}</span>
            </>
          )}
        </>
      )}
      {todayWords !== undefined && (
        <button
          type="button"
          onClick={() => setShareOpen(true)}
          title="Поделиться прогрессом (карточка для соцсетей)"
          aria-label="Поделиться прогрессом"
          className="status-icon-btn"
          style={{ color: 'var(--ink-3)' }}
        >
          <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" style={{ display: 'block', flexShrink: 0 }}>
            <circle cx="18" cy="5" r="3"/>
            <circle cx="6" cy="12" r="3"/>
            <circle cx="18" cy="19" r="3"/>
            <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/>
            <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
          </svg>
        </button>
      )}
      {!isNarrow && onToggleFocusMode && (
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={onToggleFocusMode}
          title={focusMode ? 'Выключить подсветку абзаца' : 'Подсветка текущего абзаца — остальной текст приглушён'}
          aria-label={focusMode ? 'Выключить подсветку абзаца' : 'Подсветка текущего абзаца'}
          className="status-icon-btn"
          style={{ color: focusMode ? 'var(--accent)' : 'var(--ink-3)' }}
        >
          <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" style={{ display: 'block', flexShrink: 0 }}>
            <circle cx="12" cy="12" r="3"/>
            <path d="M3 12h2M19 12h2M12 3v2M12 19v2"/>
            <path d="M5.6 5.6l1.4 1.4M16.9 16.9l1.4 1.4M5.6 18.4l1.4-1.4M16.9 7.1l1.4-1.4"/>
          </svg>
        </button>
      )}
      {!isNarrow && (
        <div ref={fontWrapperRef} style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
          <button
            onClick={() => setFontOpen(o => !o)}
            title="Шрифт редактора"
            aria-label="Шрифт редактора"
            aria-expanded={fontOpen}
            aria-haspopup="true"
            className="status-icon-btn"
            style={{
              color: fontOpen ? 'var(--accent)' : 'var(--ink-3)',
              font: '500 var(--fs-sm) var(--font-ui)',
              letterSpacing: '-0.02em',
            }}
          >
            Aa
          </button>
          {fontOpen && fontPopupPos && (
            <div style={{
              ...fontPopupPos,
              width: 180,
              background: 'var(--surface)',
              border: '1px solid var(--border-soft)',
              borderRadius: 'var(--r-2)',
              padding: 6,
              boxShadow: 'var(--shadow-pop)',
              animation: 'dropdown-in 0.12s cubic-bezier(0.22, 1, 0.36, 1) both',
            }}>
              {EDITOR_FONTS.map(f => (
                <button
                  key={f.id}
                  className="status-font-item"
                  onClick={() => { applyEditorFont(f.id); setFontOpen(false); }}
                  style={{
                    fontFamily: f.family,
                    fontSize: 'var(--fs-ui)',
                    color: activeFont === f.id ? 'var(--ink)' : 'var(--ink-3)',
                  }}
                >
                  {f.label}
                  {activeFont === f.id && (
                    <span style={{ color: 'var(--accent)', fontSize: 'var(--fs-meta)', flexShrink: 0 }}>✓</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {!isNarrow && <AmbientSoundControl />}
    </div>
    {/* Индикатор скролла: fade у правого края .status, вынесен в несклолящийся
        родитель — иначе внутри overflow-x:auto контейнера уезжал бы вместе с
        контентом. В отличие от тулбара, тут нет фонового зазора справа
        (последняя кнопка стоит впритык к краю) — поэтому рендерим fade
        ТОЛЬКО при реальном overflow (checkOverflow), иначе он приглушал бы
        иконку «Фоновые звуки» даже когда скроллить нечего. */}
    {overflowing && (
      <div aria-hidden style={{
        position: 'absolute', right: 0, top: 0, bottom: 0, width: 40,
        pointerEvents: 'none',
        background: 'linear-gradient(to right, transparent, var(--bg-deep))',
      }} />
    )}
      <ShareProgressModal
        isOpen={shareOpen}
        onClose={() => setShareOpen(false)}
        data={{
          bookTitle,
          todayWords: todayWords ?? 0,
          streak,
          totalWords: totalWords ?? words,
          goalWords,
        }}
      />
    </div>
  );
}
