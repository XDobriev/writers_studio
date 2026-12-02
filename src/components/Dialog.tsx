import { useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { overlayVariants, modalPanelVariants } from '../lib/motion';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import { trapTab, useModalFocus } from '../lib/useModalFocus';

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
  className?: string;
}

export function Dialog({
  open, onClose, children, role = 'dialog', layer = 'modal',
  label, labelledBy, describedBy, width = 400, initialFocusRef, className,
}: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useEscapeToClose(open, onClose);
  useModalFocus(open, panelRef, initialFocusRef);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="presentation"
          className={'dialog-scrim' + (layer === 'top' ? ' dialog-scrim--top' : '')}
          variants={overlayVariants}
          initial="initial"
          animate="animate"
          exit="exit"
          onClick={onClose}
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
            className={'dialog' + (className ? ' ' + className : '')}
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
