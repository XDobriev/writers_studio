import { useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { overlayVariants, modalPanelVariants } from '../lib/motion';
import { MAP_TEMPLATES, type MapTemplateId } from '../lib/mapTemplates';
import { trapTab, useModalFocus } from '../lib/useModalFocus';
import { useEscapeToClose } from '../lib/useEscapeToClose';

interface MapStyleModalProps {
  open: boolean;
  onClose: () => void;
  activeTemplateId: MapTemplateId;
  hasCustomBg: boolean;
  bgUrl: string | null;
  onSelectTemplate: (id: MapTemplateId) => void;
  onPickFile: () => void;
  onRemoveBg: () => void;
}

export function MapStyleModal({
  open, onClose, activeTemplateId, hasCustomBg, bgUrl,
  onSelectTemplate, onPickFile, onRemoveBg,
}: MapStyleModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  useModalFocus(open, panelRef);
  useEscapeToClose(open, onClose);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="presentation"
          variants={overlayVariants}
          initial="initial"
          animate="animate"
          exit="exit"
          style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 'var(--z-modal)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onClick={onClose}
        >
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Стиль карты"
            tabIndex={-1}
            variants={modalPanelVariants}
            style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-3)', padding: '22px 24px', width: 360, maxWidth: 'calc(100vw - 32px)', boxShadow: 'var(--shadow-modal)', outline: 'none' }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              trapTab(e);
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
              <span style={{ font: '500 var(--fs-md) var(--font-ui)', color: 'var(--ink)' }}>Стиль карты</span>
              <button type="button" onClick={onClose} aria-label="Закрыть" title="Закрыть" className="icon-close-btn" style={{ fontSize: 'var(--fs-xl)', padding: '0 2px' }}>×</button>
            </div>

            {/* Template picker */}
            <div style={{ font: '500 var(--fs-tiny) var(--font-mono)', color: 'var(--ink-4)', letterSpacing: '0.12em', textTransform: 'uppercase', marginBottom: 8 }}>Шаблон</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 20 }}>
              {MAP_TEMPLATES.map(t => {
                const active = activeTemplateId === t.id && !hasCustomBg;
                return (
                  <button
                    key={t.id}
                    aria-pressed={active}
                    onClick={() => onSelectTemplate(t.id)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, padding: '9px 10px',
                      borderRadius: 'var(--r-2)', cursor: 'pointer', textAlign: 'left',
                      border: active ? '1.5px solid var(--accent)' : '1px solid var(--border-soft)',
                      background: active ? 'var(--accent-soft)' : 'var(--surface-2)',
                    }}
                  >
                    <span style={{
                      width: 32, height: 20, borderRadius: 'var(--r-1)', flexShrink: 0,
                      background: t.swatchBg,
                      border: `1px solid ${t.swatchBorder}`,
                      display: 'inline-block',
                    }} />
                    <div>
                      <div style={{ font: '500 var(--fs-sm) var(--font-ui)', color: active ? 'var(--ink)' : 'var(--ink-2)' }}>{t.label}</div>
                      <div style={{ font: '400 var(--fs-label) var(--font-ui)', color: 'var(--ink-4)', marginTop: 1 }}>{t.desc}</div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Custom background */}
            <div style={{ font: '500 var(--fs-tiny) var(--font-mono)', color: 'var(--ink-4)', letterSpacing: '0.12em', textTransform: 'uppercase', marginBottom: 8 }}>Свой фон</div>
            {hasCustomBg && bgUrl ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <img
                  src={bgUrl}
                  alt="Фон карты"
                  style={{ width: 64, height: 36, objectFit: 'cover', borderRadius: 5, border: '1px solid var(--border-soft)', flexShrink: 0 }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-2)', marginBottom: 6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    Загружено
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button className="btn btn--ghost" style={{ fontSize: 'var(--fs-meta)', padding: '2px 8px' }} onClick={onPickFile}>
                      Заменить
                    </button>
                    <button className="btn btn--ghost" style={{ fontSize: 'var(--fs-meta)', padding: '2px 8px', color: 'var(--danger)' }} onClick={onRemoveBg}>
                      Удалить
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <p style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-3)', lineHeight: 1.6, margin: '0 0 10px' }}>
                  Нарисуйте карту в <strong style={{ color: 'var(--ink-2)' }}>Inkarnate</strong> или другом редакторе и загрузите как фон поверх шаблона.
                </p>
                <div style={{ font: '400 var(--fs-label) var(--font-mono)', color: 'var(--ink-4)', marginBottom: 12 }}>
                  JPG / PNG / WebP · до 5 МБ · рекомендуется 1600×900 px
                </div>
                <button className="btn" style={{ width: '100%', justifyContent: 'center', display: 'flex', gap: 6 }} onClick={onPickFile}>
                  <span aria-hidden="true">🖼</span> Выбрать файл
                </button>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
