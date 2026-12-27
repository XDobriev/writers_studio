import { useState, useRef, useEffect, useCallback } from 'react';
import { Dialog } from './Dialog';
import { LogoMark } from './LogoMark';
import {
  renderProgressCard,
  copyCanvasToClipboard,
  downloadCanvasImage,
  getProgressCardShareText,
  type ProgressCardData,
  type ProgressCardTheme,
  type ProgressCardFormat,
} from '../lib/progressCard';

export interface ShareProgressModalProps {
  isOpen: boolean;
  onClose: () => void;
  data: ProgressCardData;
}

export function ShareProgressModal({ isOpen, onClose, data }: ShareProgressModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shareTextRef = useRef<HTMLDivElement>(null);

  const [theme, setTheme] = useState<ProgressCardTheme>('dark');
  const [format, setFormat] = useState<ProgressCardFormat>('story');
  const [copiedImage, setCopiedImage] = useState(false);
  const [copiedText, setCopiedText] = useState(false);
  const [canShareFile, setCanShareFile] = useState(false);
  // Браузер не пустил в буфер обмена: говорим, что вышло вместо копирования.
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const copyNoticeRef = useRef<HTMLDivElement>(null);

  // На низком экране сообщение появляется ниже видимой части окна.
  useEffect(() => {
    if (copyNotice) copyNoticeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [copyNotice]);

  // Отрисовка на Canvas при изменении настроек или данных
  const updateCanvas = useCallback(() => {
    if (!canvasRef.current) return;
    renderProgressCard(canvasRef.current, data, { theme, format });
  }, [data, theme, format]);

  useEffect(() => {
    if (!isOpen) {
      setCopyNotice(null);
      return;
    }
    // Даем микротик для монтирования DOM-элемента canvas
    const timer = setTimeout(updateCanvas, 10);
    return () => clearTimeout(timer);
  }, [isOpen, updateCanvas]);

  // Проверка поддержки Web Share API с файлами
  useEffect(() => {
    if (typeof navigator !== 'undefined' && typeof navigator.canShare === 'function') {
      try {
        const testFile = new File([''], 'test.png', { type: 'image/png' });
        setCanShareFile(navigator.canShare({ files: [testFile] }));
      } catch {
        setCanShareFile(false);
      }
    }
  }, []);

  const handleCopyImage = async () => {
    if (!canvasRef.current) return;
    setCopyNotice(null);
    const ok = await copyCanvasToClipboard(canvasRef.current);
    if (ok) {
      setCopiedImage(true);
      setTimeout(() => setCopiedImage(false), 2000);
    } else {
      // Фоллбэк: если буфер не принял PNG напрямую (например в Firefox без флага), скачиваем
      if (!canvasRef.current) return;
      downloadCanvasImage(canvasRef.current, `progress-${format}-${theme}.png`);
      setCopyNotice('Браузер не дал скопировать картинку, поэтому она скачивается файлом.');
    }
  };

  const handleDownloadImage = () => {
    if (!canvasRef.current) return;
    const safeTitle = (data.bookTitle ?? 'progress')
      .toLowerCase()
      .replace(/[^a-zа-я0-9_-]/gi, '_')
      .slice(0, 30);
    downloadCanvasImage(canvasRef.current, `${safeTitle}-progress-${format}.png`);
  };

  const handleCopyText = async () => {
    const text = getProgressCardShareText(data);
    setCopyNotice(null);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 2000);
    } catch {
      if (!shareTextRef.current) return;
      window.getSelection()?.selectAllChildren(shareTextRef.current);
      setCopyNotice('Браузер не дал скопировать текст. Он выделен: скопируйте его вручную.');
    }
  };

  const handleNativeShare = async () => {
    if (!canvasRef.current) return;
    canvasRef.current.toBlob(async (blob) => {
      if (!blob) return;
      try {
        const file = new File([blob], 'avtorstudio-progress.png', { type: 'image/png' });
        const text = getProgressCardShareText(data);
        if (navigator.share) {
          await navigator.share({
            files: [file],
            title: 'Мой прогресс в Авторской студии',
            text,
          });
        }
      } catch {
        // Пользователь отменил шеринг или он не удался
      }
    }, 'image/png');
  };

  return (
    <Dialog open={isOpen} onClose={onClose} label="Поделиться прогрессом" width={560} className="progress-share">
      {/* Шапка модалки */}
      <div className="progress-share__head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <LogoMark size={28} />
          <div>
            <h2 style={{ font: '600 22px var(--font-serif)', margin: 0, color: 'var(--ink)' }}>
              Карточка прогресса
            </h2>
            <p style={{ margin: '2px 0 0', font: '400 13px var(--font-ui)', color: 'var(--ink-3)' }}>
              Красивая карточка с плашкой «Написано без ИИ» для сторис и чатов
            </p>
          </div>
        </div>
        <button
          type="button"
          className="btn btn--ghost progress-share__close"
          onClick={onClose}
          aria-label="Закрыть окно"
        >
          ✕
        </button>
      </div>

      {/* Переключатели формата и темы */}
      <div className="progress-share__options">
        <div className="progress-share__switch" role="group" aria-label="Формат">
          <button type="button" className="btn btn--ghost" aria-pressed={format === 'story'} onClick={() => setFormat('story')}>
            📱 Сторис 9:16
          </button>
          <button type="button" className="btn btn--ghost" aria-pressed={format === 'square'} onClick={() => setFormat('square')}>
            🖼 Квадрат 1:1
          </button>
        </div>
        <div className="progress-share__switch" role="group" aria-label="Оформление">
          <button type="button" className="btn btn--ghost" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>
            🌑 Тёмная
          </button>
          <button type="button" className="btn btn--ghost" aria-pressed={theme === 'paper'} onClick={() => setTheme('paper')}>
            📜 Пергамент
          </button>
        </div>
      </div>

      {/* Интерактивное превью карточки (Canvas) */}
      <div className="progress-preview">
        <canvas ref={canvasRef} />
      </div>

      {/* Сопровождающий текст для соцсетей */}
      <div className="progress-share__text">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
          <span style={{ font: '500 11px var(--font-mono)', color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Текст к публикации
          </span>
          <button
            type="button"
            className="btn btn--ghost progress-share__copy"
            onClick={handleCopyText}
            style={copiedText ? { color: 'var(--ok)' } : undefined}
          >
            {copiedText ? '✓ Скопировано' : 'Скопировать текст'}
          </button>
        </div>
        <div
          ref={shareTextRef}
          style={{
            font: '400 12px/1.4 var(--font-ui)',
            color: 'var(--ink-2)',
            background: 'var(--surface-2)',
            border: '1px solid var(--border-soft)',
            borderRadius: 6,
            padding: '6px 10px',
            whiteSpace: 'pre-wrap',
          }}
        >
          {getProgressCardShareText(data)}
        </div>
        <div role="status" ref={copyNoticeRef}>
          {copyNotice && (
            <p style={{ margin: '8px 0 0', font: '400 13px/1.4 var(--font-ui)', color: 'var(--ink)' }}>{copyNotice}</p>
          )}
        </div>
      </div>

      {/* Действия внизу */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end', paddingTop: 10, borderTop: '1px solid var(--border-soft)' }}>
        {canShareFile && (
          <button
            type="button"
            className="btn btn--ghost"
            onClick={handleNativeShare}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
              <circle cx="18" cy="5" r="3"/>
              <circle cx="6" cy="12" r="3"/>
              <circle cx="18" cy="19" r="3"/>
              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/>
              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
            </svg>
            Поделиться
          </button>
        )}

        <button
          type="button"
          className="btn btn--ghost"
          onClick={handleCopyImage}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
          </svg>
          {copiedImage ? 'Скопировано! ✓' : 'Скопировать картинку'}
        </button>

        <button
          type="button"
          className="btn btn--primary"
          onClick={handleDownloadImage}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="7 10 12 15 17 10"/>
            <line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
          Скачать PNG
        </button>
      </div>
    </Dialog>
  );
}
