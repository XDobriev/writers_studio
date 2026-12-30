import { useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { overlayVariants, modalPanelVariants } from '../lib/motion';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import { useKeyboardInset } from '../lib/useKeyboardInset';
import { trapTab, useHoldFocusWhileDisabled, useModalFocus } from '../lib/useModalFocus';

// Общая оболочка диалога: подложка, панель, анимация, Esc, ловушка фокуса
// и возврат фокуса. Внешний вид задают классы .dialog-scrim / .dialog
// в design-system.css — компоненты передают только содержимое и ширину.

interface DialogProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  /** alertdialog — для подтверждений необратимых действий. */
  role?: 'dialog' | 'alertdialog';
  /** top — поверх другой модалки (подтверждение, оплата). */
  layer?: 'modal' | 'top';
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  /** Ширина панели в px; на узких экранах панель сжимается до ширины окна. */
  width?: number;
  /** Куда поставить фокус при открытии; по умолчанию — на панель. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Без внутренних отступов: шапка, вкладки и прокручиваемое тело размечаются сами. */
  flush?: boolean;
  /** Ссылка на панель, если компоненту нужно управлять фокусом сам (например, при смене шага). */
  panelRef?: RefObject<HTMLDivElement>;
  className?: string;
}

export function Dialog({
  open, onClose, children, role = 'dialog', layer = 'modal',
  label, labelledBy, describedBy, width = 400, initialFocusRef, flush = false, panelRef: externalPanelRef, className,
}: DialogProps) {
  const ownPanelRef = useRef<HTMLDivElement>(null);
  const panelRef = externalPanelRef ?? ownPanelRef;
  const scrimRef = useRef<HTMLDivElement>(null);
  // Выделение текста, отпущенное за краем панели, не должно закрывать окно:
  // подложка закрывает, только если и нажатие началось на ней.
  const pressedInPanel = useRef(false);
  const openRef = useRef(open);
  openRef.current = open;
  useEscapeToClose(open, onClose);
  useModalFocus(open, panelRef, initialFocusRef);
  useHoldFocusWhileDisabled(open, panelRef);
  useKeyboardInset(open, scrimRef);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={scrimRef}
          role="presentation"
          className={'dialog-scrim' + (layer === 'top' ? ' dialog-scrim--top' : '')}
          variants={overlayVariants}
          initial="initial"
          animate="animate"
          exit="exit"
          onMouseDown={(e) => { pressedInPanel.current = e.target !== e.currentTarget; }}
          onClick={() => { if (openRef.current && !pressedInPanel.current) onClose(); }}
        >
          <motion.div
            ref={panelRef}
            role={role}
            aria-modal="true"
            aria-label={label}
            aria-labelledby={labelledBy}
            aria-describedby={describedBy}
            tabIndex={-1}
            variants={modalPanelVariants}
            className={'dialog' + (flush ? ' dialog--flush' : '') + (className ? ' ' + className : '')}
            style={{ '--dialog-width': `${width}px` } as CSSProperties}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => trapTab(e)}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
