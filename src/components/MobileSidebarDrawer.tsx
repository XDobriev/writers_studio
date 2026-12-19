import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Book } from '../lib/supabase';
import type { ChapterMeta, ChapterActions } from '../lib/chapters';
import { Sidebar } from './Sidebar';
import { returnFocus, trapTab } from '../lib/useModalFocus';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import { useCloseOnBookSearch } from '../lib/bookSearchStore';

interface MobileSidebarDrawerProps {
  open: boolean;
  onClose: () => void;
  book?: Book | null;
  subtitle?: string;
  chapters?: ChapterMeta[];
  activeChapterId?: string | null;
  chapterActions?: ChapterActions;
  children?: ReactNode;
}

export function MobileSidebarDrawer({
  open,
  onClose,
  book,
  subtitle,
  chapters,
  activeChapterId,
  chapterActions,
  children,
}: MobileSidebarDrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  // Незавершённая CSS-анимация (fill-mode: both) держит transform отличным от
  // none даже в состоянии покоя — это создаёт containing block и клипует
  // position:fixed потомков (например, SettingsModal) шириной панели.
  // Снимаем animation после входа, чтобы transform схлопнулся обратно в none.
  const [entered, setEntered] = useState(false);

  useEscapeToClose(open, onClose);
  useCloseOnBookSearch(() => { if (open) onClose(); });

  // Save focus on open, restore on close
  useEffect(() => {
    if (open) {
      prevFocusRef.current = document.activeElement as HTMLElement;
      panelRef.current?.focus();
    } else {
      returnFocus(prevFocusRef.current, panelRef.current);
      prevFocusRef.current = null;
    }
  }, [open]);

  if (!open) return null;

  return (
    <>
      <div
        role="presentation"
        onClick={onClose}
        style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 'calc(var(--z-drawer) - 1)' }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Навигация"
        tabIndex={-1}
        className="as"
        onKeyDown={(e) => {
          trapTab(e);
        }}
        onAnimationEnd={() => setEntered(true)}
        style={{
          position: 'fixed', top: 0, left: 0, width: 280, height: '100%',
          zIndex: 'var(--z-drawer)', boxShadow: 'var(--shadow-drawer-left)',
          animation: entered ? 'none' : 'panel-enter-left 0.2s cubic-bezier(0.22, 1, 0.36, 1) both',
          outline: 'none',
        }}
      >
        <Sidebar
          book={book}
          subtitle={subtitle}
          chapters={chapters}
          activeChapterId={activeChapterId}
          chapterActions={chapterActions}
        >
          {children}
        </Sidebar>
      </div>
    </>
  );
}
