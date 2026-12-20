import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from './RichEditor';
import { Icon } from './Icon';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import { trapTab } from '../lib/useModalFocus';
import { openBookSearch } from '../lib/bookSearchStore';
import { bookSearchTitle } from '../lib/shortcuts';

// Кнопки тулбара действуют по click (работает и с клавиатуры); mousedown гасим,
// чтобы клик мышью не уводил фокус и выделение из текста.
const keepFocus = (e: React.MouseEvent) => e.preventDefault();

type EditorMode = 'studio' | 'left' | 'right' | 'page';

interface ToolbarProps {
  editor: Editor | null;
  mode?: EditorMode;
  setMode?: (m: EditorMode) => void;
  variant?: 'studio' | 'pill';
  showModes?: boolean;
  isMobile?: boolean;
  /** Правая панель не помещается в ряд (планшет): кнопка в тулбаре выдвигает её (B-17). */
  onToggleRight?: () => void;
  rightOpen?: boolean;
  /** Лупа «Поиск по книге»; в демо искать нечем. */
  search?: boolean;
}

export function SearchButton() {
  return (
    <button type="button" className="tb-btn" title={bookSearchTitle()} aria-label="Поиск по книге" onMouseDown={keepFocus} onClick={openBookSearch} style={{ flexShrink: 0 }}>
      <Icon name="search" size={16} />
    </button>
  );
}

const STUDIO_TIP = 'Студия — обе боковые панели рядом с текстом';
const STUDIO_TIP_DRAWER = 'Студия — главы рядом с текстом, заметки и версии по кнопке';

export function ModeSegment({ mode, setMode, rightAsDrawer = false }: {
  mode: EditorMode;
  setMode: (m: EditorMode) => void;
  rightAsDrawer?: boolean;
}) {
  const opts: Array<[EditorMode, Parameters<typeof Icon>[0]['name'], string]> = [
    ['studio', 'layout', rightAsDrawer ? STUDIO_TIP_DRAWER : STUDIO_TIP],
    ['left', 'panel', 'Рукопись — оглавление глав, без правой панели'],
    ['right', 'note', 'Сплит — редактор и заметки рядом'],
    ['page', 'focus', 'Фокус — чистый лист, без боковых панелей'],
  ];
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2, padding: 2, borderRadius: 'var(--r-2)', background: 'var(--bg-deep)', border: '1px solid var(--border-soft)' }}>
      {opts.map(([k, icn, tip]) => (
        <button
          key={k}
          type="button"
          // Мышью режим переключают, не выходя из текста: курсор остаётся на месте.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setMode(k)}
          title={tip}
          aria-label={tip}
          className={'tb-btn' + (mode === k ? ' tb-btn--on' : '')}
          style={{ height: 24, padding: '0 6px', borderRadius: 'var(--r-6)', color: mode === k ? 'var(--ink)' : 'var(--ink-3)' }}
        >
          <Icon name={icn} size={14} />
        </button>
      ))}
    </div>
  );
}

const TEXT_COLORS: Array<{ label: string; value: string }> = [
  { label: 'Чёрный',          value: '#0f172a' },
  { label: 'Тёмно-серый',     value: '#374151' },
  { label: 'Серый',           value: '#6b7280' },
  { label: 'Светло-серый',    value: '#9ca3af' },
  { label: 'Бледно-серый',    value: '#d1d5db' },
  { label: 'Почти белый',     value: '#f9fafb' },
  { label: 'Тёмно-красный',   value: '#991b1b' },
  { label: 'Красный',         value: '#ef4444' },
  { label: 'Оранжевый',       value: '#f97316' },
  { label: 'Янтарный',        value: '#f59e0b' },
  { label: 'Лаймовый',        value: '#84cc16' },
  { label: 'Зелёный',         value: '#22c55e' },
  { label: 'Бирюзовый',       value: '#14b8a6' },
  { label: 'Голубой',         value: '#0ea5e9' },
  { label: 'Синий',           value: '#3b82f6' },
  { label: 'Индиго',          value: '#6366f1' },
  { label: 'Фиолетовый',      value: '#8b5cf6' },
  { label: 'Пурпурный',       value: '#a855f8' },
  { label: 'Фуксия',          value: '#d946ef' },
  { label: 'Розовый',         value: '#ec4899' },
  { label: 'Малиновый',       value: '#f43f5e' },
  { label: 'Алый',            value: '#e11d48' },
  { label: 'Коричневый',      value: '#92400e' },
  { label: 'Сланцевый',       value: '#475569' },
];

const HIGHLIGHT_COLORS: Array<{ label: string; value: string }> = [
  { label: 'Светло-красный',    value: '#fee2e2' },
  { label: 'Светло-оранжевый',  value: '#ffedd5' },
  { label: 'Светло-янтарный',   value: '#fef3c7' },
  { label: 'Светло-жёлтый',     value: '#fefce8' },
  { label: 'Светло-лаймовый',   value: '#f7fee7' },
  { label: 'Светло-зелёный',    value: '#dcfce7' },
  { label: 'Изумрудный',        value: '#d1fae5' },
  { label: 'Светло-бирюзовый',  value: '#ccfbf1' },
  { label: 'Светло-голубой',    value: '#cffafe' },
  { label: 'Светло-небесный',   value: '#e0f2fe' },
  { label: 'Светло-синий',      value: '#dbeafe' },
  { label: 'Светло-индиго',     value: '#e0e7ff' },
  { label: 'Светло-фиолетовый', value: '#ede9fe' },
  { label: 'Светло-пурпурный',  value: '#f3e8ff' },
  { label: 'Светло-сиреневый',  value: '#fae8ff' },
  { label: 'Светло-розовый',    value: '#fce7f3' },
  { label: 'Светло-малиновый',  value: '#ffe4e6' },
  { label: 'Светло-серый',      value: '#f1f5f9' },
  { label: 'Кораллово-розовый', value: '#fecaca' },
  { label: 'Медово-оранжевый',  value: '#fed7aa' },
  { label: 'Медово-жёлтый',     value: '#fde68a' },
  { label: 'Мятно-зелёный',     value: '#bbf7d0' },
  { label: 'Бирюзово-мятный',   value: '#a5f3fc' },
  { label: 'Лавандовый',        value: '#ddd6fe' },
];

function btnCls(active: boolean) {
  return 'tb-btn' + (active ? ' tb-btn--on' : '');
}

function PortalDropdown({
  anchor,
  onClose,
  children,
}: {
  anchor: HTMLElement;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const rect = anchor.getBoundingClientRect();
  const spaceBelow = window.innerHeight - rect.bottom;
  const openAbove = spaceBelow < 240 && rect.top > spaceBelow;
  const posY = openAbove
    ? { bottom: window.innerHeight - rect.top + 4 }
    : { top: rect.bottom + 4 };
  const availableHeight = openAbove ? rect.top : spaceBelow;
  const scrollStyle = availableHeight < 240
    ? { maxHeight: Math.max(0, availableHeight - 8), overflowY: 'auto' as const, scrollbarWidth: 'thin' as const, scrollbarColor: 'var(--surface-3) transparent' }
    : undefined;
  const viewportWidth = window.innerWidth;

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    const maxLeft = viewportWidth - panel.getBoundingClientRect().width - 8;
    panel.style.left = `${Math.max(8, Math.min(rect.left, maxLeft))}px`;
  }, [rect.left, viewportWidth]);

  useEscapeToClose(true, onClose);

  // Открыли с клавиатуры (фокус остался на кнопке) — переходим к пунктам и
  // возвращаем фокус на кнопку при закрытии. Мышью фокус остаётся в тексте.
  useEffect(() => {
    if (document.activeElement !== anchor) return;
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    return () => { if (anchor.isConnected) anchor.focus(); };
  }, [anchor]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (
        !ref.current?.contains(e.target as Node) &&
        !anchor.contains(e.target as Node)
      ) {
        onClose();
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [anchor, onClose]);

  return createPortal(
    <div
      ref={ref}
      style={{ position: 'fixed', ...posY, ...scrollStyle, width: 'max-content', zIndex: 'var(--z-dropdown)' }}
      onMouseDown={(e) => { e.preventDefault(); e.nativeEvent.stopPropagation(); }}
      onKeyDown={(e) => trapTab(e)}
    >
      {children}
    </div>,
    document.body
  );
}

function HeadingDropdown({ editor }: { editor: Editor | null }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);

  const current = editor?.isActive('heading', { level: 1 })
    ? 'H1'
    : editor?.isActive('heading', { level: 2 })
    ? 'H2'
    : editor?.isActive('heading', { level: 3 })
    ? 'H3'
    : '¶';

  const set = (action: () => void) => (ev: React.MouseEvent) => {
    ev.preventDefault();
    action();
    setOpen(false);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="tb-sel"
        title="Уровень текста"
        aria-label="Уровень текста"
        aria-expanded={open}
        aria-haspopup="true"
        disabled={!editor}
        onMouseDown={keepFocus} onClick={(ev) => { ev.preventDefault(); setOpen((v) => !v); }}
      >
        {current} <Icon name="chevd" size={12} />
      </button>
      {open && btnRef.current && (
        <PortalDropdown anchor={btnRef.current} onClose={() => setOpen(false)}>
          <div style={{
            background: 'var(--bg-deep)', border: '1px solid var(--border)', borderRadius: 'var(--r-2)',
            padding: 4, boxShadow: 'var(--shadow-pop)',
            minWidth: 160, display: 'flex', flexDirection: 'column', gap: 2,
          }}>
            <button
              type="button"
              className={btnCls(!editor?.isActive('heading'))}
              style={{ justifyContent: 'flex-start', padding: '6px 10px', fontSize: 'var(--fs-ui)' }}
              onMouseDown={keepFocus} onClick={set(() => editor?.chain().focus().setParagraph().run())}
            >Обычный текст</button>
            <button
              type="button"
              className={btnCls(!!editor?.isActive('heading', { level: 1 }))}
              style={{ justifyContent: 'flex-start', padding: '6px 10px', fontSize: 'var(--fs-title)', fontWeight: 600, fontFamily: 'var(--font-serif)' }}
              onMouseDown={keepFocus} onClick={set(() => editor?.chain().focus().toggleHeading({ level: 1 }).run())}
            >Заголовок 1</button>
            <button
              type="button"
              className={btnCls(!!editor?.isActive('heading', { level: 2 }))}
              style={{ justifyContent: 'flex-start', padding: '6px 10px', fontSize: 'var(--fs-lg)', fontWeight: 600, fontFamily: 'var(--font-serif)' }}
              onMouseDown={keepFocus} onClick={set(() => editor?.chain().focus().toggleHeading({ level: 2 }).run())}
            >Заголовок 2</button>
            <button
              type="button"
              className={btnCls(!!editor?.isActive('heading', { level: 3 }))}
              style={{ justifyContent: 'flex-start', padding: '6px 10px', fontSize: 'var(--fs-ui)', fontWeight: 600, fontFamily: 'var(--font-serif)' }}
              onMouseDown={keepFocus} onClick={set(() => editor?.chain().focus().toggleHeading({ level: 3 }).run())}
            >Заголовок 3</button>
          </div>
        </PortalDropdown>
      )}
    </>
  );
}

const ALIGNMENTS = [
  { value: 'left',    icon: 'align',        label: 'По левому краю' },
  { value: 'center',  icon: 'aligncenter',  label: 'По центру' },
  { value: 'right',   icon: 'alignright',   label: 'По правому краю' },
  { value: 'justify', icon: 'alignjustify', label: 'По ширине' },
] as const;

/** Четыре выравнивания одной кнопкой — для узкого тулбара (что видно, решает CSS). */
function AlignDropdown({ editor }: { editor: Editor | null }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const current = ALIGNMENTS.find((a) => editor?.isActive({ textAlign: a.value })) ?? ALIGNMENTS[0];

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="tb-btn tb-align-menu"
        title="Выравнивание"
        aria-label="Выравнивание"
        aria-expanded={open}
        aria-haspopup="true"
        disabled={!editor}
        onMouseDown={keepFocus} onClick={(ev) => { ev.preventDefault(); setOpen((v) => !v); }}
      >
        <Icon name={current.icon} /> <Icon name="chevd" size={12} />
      </button>
      {open && btnRef.current && (
        <PortalDropdown anchor={btnRef.current} onClose={() => setOpen(false)}>
          <div style={{
            background: 'var(--bg-deep)', border: '1px solid var(--border)', borderRadius: 'var(--r-2)',
            padding: 4, boxShadow: 'var(--shadow-pop)',
            minWidth: 180, display: 'flex', flexDirection: 'column', gap: 2,
          }}>
            {ALIGNMENTS.map((a) => (
              <button
                key={a.value}
                type="button"
                className={btnCls(!!editor?.isActive({ textAlign: a.value }))}
                style={{ justifyContent: 'flex-start', gap: 8, padding: '6px 10px', fontSize: 'var(--fs-ui)' }}
                onMouseDown={keepFocus}
                onClick={(ev) => { ev.preventDefault(); editor?.chain().focus().setTextAlign(a.value).run(); setOpen(false); }}
              ><Icon name={a.icon} />{a.label}</button>
            ))}
          </div>
        </PortalDropdown>
      )}
    </>
  );
}

interface ColorPopoverProps {
  editor: Editor | null;
  kind: 'text' | 'highlight';
}

function ColorPopover({ editor, kind }: ColorPopoverProps) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const palette = kind === 'text' ? TEXT_COLORS : HIGHLIGHT_COLORS;
  const icon = kind === 'text' ? 'color' : 'highlight';
  const title = kind === 'text' ? 'Цвет текста' : 'Выделение цветом';

  const apply = (value: string) => (ev: React.MouseEvent) => {
    ev.preventDefault();
    if (!editor) return;
    if (kind === 'text') {
      if (value) editor.chain().focus().setColor(value).run();
      else editor.chain().focus().unsetColor().run();
    } else {
      if (value) editor.chain().focus().setHighlight({ color: value }).run();
      else editor.chain().focus().unsetHighlight().run();
    }
    setOpen(false);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="tb-btn"
        title={title}
        aria-label={title}
        aria-expanded={open}
        aria-haspopup="true"
        disabled={!editor}
        onMouseDown={keepFocus} onClick={(ev) => { ev.preventDefault(); setOpen((v) => !v); }}
      >
        <Icon name={icon} />
      </button>
      {open && btnRef.current && (
        <PortalDropdown anchor={btnRef.current} onClose={() => setOpen(false)}>
          <div style={{
            background: 'var(--bg-deep)', border: '1px solid var(--border)', borderRadius: 'var(--r-2)',
            padding: 8, boxShadow: 'var(--shadow-pop)',
            display: 'flex', flexDirection: 'column', gap: 6,
          }}>
            <button
              type="button"
              title={kind === 'text' ? 'По умолчанию' : 'Снять выделение'}
              onMouseDown={keepFocus} onClick={apply('')}
              className="tb-icon-btn"
              style={{
                height: 22, borderRadius: 5, padding: '0 8px',
                border: '1px solid var(--border-soft)',
                fontSize: 'var(--fs-meta)', color: 'var(--ink-3)',
              }}
            >
              {kind === 'text' ? 'По умолчанию' : 'Снять выделение'}
            </button>
            <div style={{
              display: 'grid', gridTemplateColumns: 'repeat(6, 22px)', gap: 4,
            }}>
              {palette.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  title={c.label}
                  aria-label={c.label}
                  onMouseDown={keepFocus} onClick={apply(c.value)}
                  style={{
                    width: 22, height: 22, borderRadius: 5,
                    border: '1px solid oklch(0 0 0 / 0.15)',
                    background: c.value,
                    cursor: 'pointer',
                  }}
                />
              ))}
            </div>
          </div>
        </PortalDropdown>
      )}
    </>
  );
}

function LinkPopover({ editor }: { editor: Editor | null }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const btnRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const active = !!editor?.isActive('link');

  useEscapeToClose(open, () => {
    setOpen(false);
    btnRef.current?.focus();
  });

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (
        !popoverRef.current?.contains(e.target as Node) &&
        !btnRef.current?.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  const toggleOpen = (ev: React.MouseEvent) => {
    ev.preventDefault();
    const current = (editor?.getAttributes('link').href as string | undefined) ?? '';
    setUrl(current);
    setOpen(v => !v);
  };

  const apply = () => {
    if (!editor) return;
    const trimmed = url.trim();
    if (!trimmed) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
    } else {
      const href = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    }
    setOpen(false);
  };

  const remove = (ev: React.MouseEvent) => {
    ev.preventDefault();
    editor?.chain().focus().extendMarkRange('link').unsetLink().run();
    setOpen(false);
  };

  const openHref = (ev: React.MouseEvent) => {
    ev.preventDefault();
    const href = editor?.getAttributes('link').href as string | undefined;
    if (href) window.open(href, '_blank', 'noopener,noreferrer');
  };

  const rect = btnRef.current?.getBoundingClientRect();
  const spaceBelow = rect ? window.innerHeight - rect.bottom : 200;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        title="Ссылка"
        aria-label="Ссылка"
        aria-expanded={open}
        aria-haspopup="true"
        className={btnCls(active)}
        disabled={!editor}
        onMouseDown={keepFocus} onClick={toggleOpen}
      ><Icon name="link" /></button>
      {open && rect && createPortal(
        <div
          ref={popoverRef}
          style={{
            position: 'fixed',
            ...(spaceBelow < 180 && rect.top > spaceBelow
              ? { bottom: window.innerHeight - rect.top + 4 }
              : { top: rect.bottom + 4 }
            ),
            left: Math.max(8, Math.min(rect.left, window.innerWidth - 310)), zIndex: 'var(--z-dropdown)',
            background: 'var(--bg-deep)', border: '1px solid var(--border)',
            borderRadius: 'var(--r-10)', padding: 10, boxShadow: 'var(--shadow-pop)',
            width: 302, maxWidth: 'calc(100vw - 16px)', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 6,
          }}
          onMouseDown={e => e.stopPropagation()}
        >
          <input
            ref={inputRef}
            type="url"
            aria-label="Адрес ссылки"
            value={url}
            onChange={e => setUrl(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); apply(); }
            }}
            placeholder="https://..."
            className="input"
            style={{ width: '100%', fontSize: 'var(--fs-ui)', boxSizing: 'border-box' }}
          />
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              onMouseDown={keepFocus} onClick={e => { e.preventDefault(); apply(); }}
              style={{
                flex: 1, height: 28, borderRadius: 'var(--r-6)', border: 'none', cursor: 'pointer',
                background: 'var(--accent-deep)', color: 'var(--on-accent)', fontSize: 'var(--fs-sm)', fontWeight: 500,
              }}
            >Применить</button>
            {active && (
              <button
                type="button"
                title="Открыть ссылку"
                aria-label="Открыть ссылку"
                onMouseDown={keepFocus} onClick={openHref}
                className="tb-icon-btn"
                style={{ width: 28, height: 28, borderRadius: 'var(--r-6)', border: '1px solid var(--border-soft)', color: 'var(--ink-2)' }}
              ><Icon name="eye" size={13} /></button>
            )}
            {active && (
              <button
                type="button"
                title="Убрать ссылку"
                aria-label="Убрать ссылку"
                onMouseDown={keepFocus} onClick={remove}
                className="tb-icon-btn"
                style={{ width: 28, height: 28, borderRadius: 'var(--r-6)', border: '1px solid var(--border-soft)', color: 'var(--ink-2)' }}
              ><Icon name="unlink" size={13} /></button>
            )}
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

export function EditorToolbar({ editor, mode, setMode, variant = 'studio', showModes = true, isMobile = false, onToggleRight, rightOpen = false, search = false }: ToolbarProps) {
  const can = editor !== null;
  const run = (fn: (e: Editor) => void) => (ev: React.MouseEvent) => {
    ev.preventDefault();
    if (editor) fn(editor);
  };
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollLeft = 0;
  }, []);

  const buttons = (
    <>
      <button
        type="button"
        title="Отменить (Ctrl+Z)"
        aria-label="Отменить (Ctrl+Z)"
        className="tb-btn"
        disabled={!can || !editor?.can().undo()}
        onMouseDown={keepFocus} onClick={run((e) => e.chain().focus().undo().run())}
      ><Icon name="undo" /></button>
      <button
        type="button"
        title="Повторить (Ctrl+Shift+Z)"
        aria-label="Повторить (Ctrl+Shift+Z)"
        className="tb-btn"
        disabled={!can || !editor?.can().redo()}
        onMouseDown={keepFocus} onClick={run((e) => e.chain().focus().redo().run())}
      ><Icon name="redo" /></button>
      <span className="tb-sep" />

      <HeadingDropdown editor={editor} />
      <span className="tb-sep" />

      <button
        type="button"
        title="Жирный (Ctrl+B)"
        aria-label="Жирный (Ctrl+B)"
        className={btnCls(!!editor?.isActive('bold'))}
        disabled={!can}
        onMouseDown={keepFocus} onClick={run((e) => e.chain().focus().toggleBold().run())}
      ><Icon name="bold" /></button>
      <button
        type="button"
        title="Курсив (Ctrl+I)"
        aria-label="Курсив (Ctrl+I)"
        className={btnCls(!!editor?.isActive('italic'))}
        disabled={!can}
        onMouseDown={keepFocus} onClick={run((e) => e.chain().focus().toggleItalic().run())}
      ><Icon name="italic" /></button>
      <button
        type="button"
        title="Подчёркнутый (Ctrl+U)"
        aria-label="Подчёркнутый (Ctrl+U)"
        className={btnCls(!!editor?.isActive('underline'))}
        disabled={!can}
        onMouseDown={keepFocus} onClick={run((e) => e.chain().focus().toggleUnderline().run())}
      ><Icon name="underline" /></button>
      {!isMobile && (
        <>
          <button
            type="button"
            title="Зачёркнутый"
            aria-label="Зачёркнутый"
            className={btnCls(!!editor?.isActive('strike'))}
            disabled={!can}
            onMouseDown={keepFocus} onClick={run((e) => e.chain().focus().toggleStrike().run())}
          ><Icon name="strike" /></button>
          <button
            type="button"
            title="Очистить форматирование"
            aria-label="Очистить форматирование"
            className="tb-btn"
            disabled={!can}
            onMouseDown={keepFocus} onClick={run((e) => e.chain().focus().unsetAllMarks().clearNodes().run())}
          ><Icon name="clear" /></button>
        </>
      )}
      <span className="tb-sep" />

      <ColorPopover editor={editor} kind="text" />
      {!isMobile && <ColorPopover editor={editor} kind="highlight" />}
      <span className="tb-sep" />

      {!isMobile && (
        <>
          <span className="tb-align">
            {ALIGNMENTS.map((a) => (
              <button
                key={a.value}
                type="button"
                title={a.label}
                aria-label={a.label}
                className={btnCls(!!editor?.isActive({ textAlign: a.value }))}
                disabled={!can}
                onMouseDown={keepFocus} onClick={run((e) => e.chain().focus().setTextAlign(a.value).run())}
              ><Icon name={a.icon} /></button>
            ))}
          </span>
          <AlignDropdown editor={editor} />
          <span className="tb-sep" />
        </>
      )}

      <button
        type="button"
        title="Маркированный список"
        aria-label="Маркированный список"
        className={btnCls(!!editor?.isActive('bulletList'))}
        disabled={!can}
        onMouseDown={keepFocus} onClick={run((e) => e.chain().focus().toggleBulletList().run())}
      ><Icon name="list" /></button>
      <button
        type="button"
        title="Нумерованный список"
        aria-label="Нумерованный список"
        className={btnCls(!!editor?.isActive('orderedList'))}
        disabled={!can}
        onMouseDown={keepFocus} onClick={run((e) => e.chain().focus().toggleOrderedList().run())}
      ><Icon name="olist" /></button>
      <span className="tb-sep" />

      {!isMobile && (
        <>
          <button
            type="button"
            title="Цитата"
            aria-label="Цитата"
            className={btnCls(!!editor?.isActive('blockquote'))}
            disabled={!can}
            onMouseDown={keepFocus} onClick={run((e) => e.chain().focus().toggleBlockquote().run())}
          ><Icon name="quote" /></button>
          <button
            type="button"
            title="Горизонтальная линия"
            aria-label="Горизонтальная линия"
            className="tb-btn"
            disabled={!can}
            onMouseDown={keepFocus} onClick={run((e) => e.chain().focus().setHorizontalRule().run())}
          ><Icon name="hr" /></button>
          <span className="tb-sep" />
        </>
      )}

      <LinkPopover editor={editor} />
    </>
  );

  if (variant === 'studio') {
    return (
      <div className={'editor-toolbar' + (isMobile ? ' editor-toolbar--mobile' : '') + (onToggleRight ? ' editor-toolbar--notes-btn' : '')}>
        <div className="editor-toolbar__formatting">
          <div ref={scrollRef} className="tb">
            {buttons}
          </div>
        </div>
        {showModes && mode && setMode && (
          <div className="editor-toolbar__modes">
            {search && <SearchButton />}
            {onToggleRight && (
              <button
                type="button"
                className={'tb-btn' + (rightOpen ? ' tb-btn--on' : '')}
                onClick={onToggleRight}
                aria-pressed={rightOpen}
                title="Заметки и версии"
                aria-label="Заметки и версии"
              >
                <Icon name="note" size={16} />
              </button>
            )}
            <ModeSegment mode={mode} setMode={setMode} rightAsDrawer={Boolean(onToggleRight)} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'nowrap',
      background: 'var(--bg-deep)', border: '1px solid var(--border)', borderRadius: 18,
      padding: '6px 10px', boxShadow: 'var(--shadow-pop)',
      maxWidth: '100%', overflowX: 'auto', overflowY: 'hidden', scrollbarWidth: 'none',
    } as React.CSSProperties}>
      {buttons}
    </div>
  );
}
