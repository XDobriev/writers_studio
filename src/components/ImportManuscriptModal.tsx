import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useManuscriptImport } from '../lib/useManuscriptImport';
import { isArchiveFileName } from '../lib/bookArchive';
import { IMPORT_ACCEPT } from '../lib/importManuscript';
import { getChapterParagraphPreviews, type SplitMode } from '../lib/importSplit';
import { plural } from '../lib/i18n';
import { isFocusLost, returnToText } from '../lib/useModalFocus';
import type { PlanLimits } from '../lib/profiles';
import { ArchiveRestore } from './ArchiveRestore';
import { ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';
import { ErrorBanner } from './ErrorBanner';

/** Около 100 тыс. знаков: с этого объёма буква на телефоне появляется с задержкой (T-50). */
const LONG_CHAPTER = 15_000;

const MODE_LABELS: Record<SplitMode, string> = {
  headings: 'По заголовкам',
  pattern: 'По «Глава N»',
  single: 'Одной главой',
};

/**
 * Импорт рукописи в новую книгу: выбор файла → предпросмотр глав (название книги,
 * способ разбивки, склейка соседних глав, разрезка) → «Создать книгу». Логика — useManuscriptImport.
 * ZIP — полный архив книги: его восстанавливает ArchiveRestore.
 */
export function ImportManuscriptModal({ isOpen, onClose, userId, limits, trialAhead = false, cover, onNeedUpgrade, initialFile, onCreated }: {
  isOpen: boolean;
  onClose: () => void;
  userId: string | undefined;
  limits: PlanLimits;
  /** Проба Pro включится сама, как только книга появится. */
  trialAhead?: boolean;
  /** Цвет обложки новой книги. */
  cover: string;
  /** import — формат рукописи только для Pro, archive — архив не помещается на Free; file — что было выбрано. */
  onNeedUpgrade: (feature: 'import' | 'archive', file: File) => void;
  /** Файл, выбранный раньше (в калькуляторе до входа или до включения Pro): читается сразу при открытии. */
  initialFile?: File | null;
  onCreated?: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [expandedSplitIndex, setExpandedSplitIndex] = useState<number | null>(null);
  const imp = useManuscriptImport({ userId, isPro: limits.canExportRich, cover, onNeedUpgrade: (file) => onNeedUpgrade('import', file), onCreated });
  const { state, reset, loadFile } = imp;
  const [archiveFile, setArchiveFile] = useState<File | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const busy = state.kind === 'parsing' || state.kind === 'creating';

  const close = () => {
    if (state.kind === 'creating' || restoring) return;
    setArchiveFile(null);
    setExpandedSplitIndex(null);
    setConfirmDiscard(false);
    reset();
    onClose();
  };

  // Esc и касание мимо окна легко задеть случайно; «Отмена» — осознанное решение, она не спрашивает.
  const requestClose = () => {
    if (state.kind === 'preview' && (imp.isCustomized || imp.title !== state.parsed.title)) setConfirmDiscard(true);
    else close();
  };

  const takeFile = (file: File | undefined) => {
    if (!file) return;
    if (isArchiveFileName(file.name)) setArchiveFile(file);
    else void loadFile(file);
  };

  useEffect(() => {
    if (isOpen && initialFile) takeFile(initialFile);
    // loadFile меняется вместе с тарифом: повторный разбор сбросил бы правки глав в окне.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialFile]);

  useEffect(() => {
    const panel = panelRef.current;
    // Книга не создалась — фокус уже вернулся на «Создать книгу»: не отбираем.
    if (isOpen && panel && !panel.contains(document.activeElement)) panel.focus();
  }, [isOpen, state.kind, archiveFile]);

  // Склейка, разрезка и сброс убирают нажатую кнопку: фокус остаётся у той главы, с которой работали.
  const listRef = useRef<HTMLOListElement>(null);
  const modesRef = useRef<HTMLDivElement>(null);
  const focusAfterRef = useRef<number | 'mode' | null>(null);
  useEffect(() => {
    const at = focusAfterRef.current;
    if (at === null) return;
    focusAfterRef.current = null;
    const target = at === 'mode'
      ? modesRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')
      : listRef.current?.children[at]?.querySelector<HTMLElement>('button');
    if (target && isFocusLost(target)) returnToText(target); // зажатый Enter не должен склеить и следующие
  });

  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    takeFile(e.dataTransfer.files[0]);
  };

  if (archiveFile) {
    return (
      <Dialog open={isOpen} onClose={close} label="Восстановление из архива" width={560} panelRef={panelRef}>
        <h2 style={{ font: '600 var(--fs-headline) var(--font-serif)' }}>Восстановление из архива</h2>
        <ArchiveRestore
          file={archiveFile} userId={userId} limits={limits} trialAhead={trialAhead} onBusy={setRestoring}
          onReset={() => setArchiveFile(null)}
          onClose={() => { setArchiveFile(null); onClose(); }}
          onNeedUpgrade={() => { setArchiveFile(null); onNeedUpgrade('archive', archiveFile); }}
        />
      </Dialog>
    );
  }

  const totalWords = imp.chapters.reduce((s, c) => s + c.words, 0);
  const longChapters = imp.chapters.filter((c) => c.words > LONG_CHAPTER).length;

  return (
    <>
    <Dialog open={isOpen} onClose={requestClose} label="Импорт рукописи" width={560} panelRef={panelRef}>
      <h2 style={{ font: '600 var(--fs-headline) var(--font-serif)' }}>Импорт рукописи</h2>

      {imp.error && <ErrorBanner message={imp.error} onDismiss={imp.clearError} size="sm" />}

      {state.kind === 'idle' && (
        <label
          className={isDragOver ? 'import-drop import-drop--over' : 'import-drop'}
          onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={onDrop}
        >
          <input
            type="file"
            accept={`${IMPORT_ACCEPT},.zip`}
            className="import-drop__input"
            aria-label="Выбрать файл рукописи"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              takeFile(file);
            }}
          />
          <span className="import-drop__title">Перетащите файл сюда или нажмите, чтобы выбрать</span>
          <span className="import-drop__hint">DOCX, TXT, Markdown — бесплатно · FB2, EPUB — Pro · до 20 МБ</span>
          <span className="import-drop__hint">Главы найдём по заголовкам или строкам «Глава 1», перед созданием покажем список</span>
          <span className="import-drop__hint">Полный архив книги из студии (ZIP) восстановится со всем содержимым</span>
        </label>
      )}

      {state.kind === 'parsing' && (
        <div className="import-status" role="status">
          <span className="btn-spinner" /> Читаем «{state.fileName}»…
        </div>
      )}

      {(state.kind === 'preview' || state.kind === 'creating') && (
        <>
          <div>
            <label htmlFor="import-title" className="label">Название книги</label>
            <input
              id="import-title"
              className="input"
              value={imp.title}
              maxLength={120}
              disabled={state.kind === 'creating'}
              onChange={(e) => imp.setTitle(e.target.value)}
            />
            {state.parsed.author && <div className="input-hint">Автор: {state.parsed.author}</div>}
          </div>

          <div>
            <div className="label" id="import-mode-label">Разбивка на главы</div>
            <div className="import-modes" role="radiogroup" aria-labelledby="import-mode-label" ref={modesRef}>
              {state.options.map((o) => (
                <button
                  key={o.mode}
                  type="button"
                  role="radio"
                  aria-checked={state.mode === o.mode}
                  className="import-mode"
                  disabled={state.kind === 'creating' || !o.available}
                  onClick={() => imp.setMode(o.mode)}
                >
                  {MODE_LABELS[o.mode]}
                  <span className="import-mode__count">
                    {o.available ? o.count : 'не найдено'}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {state.parsed.notices.length > 0 && (
            <ul className="import-notices" aria-label="Что перенесётся иначе">
              {state.parsed.notices.map((n) => <li key={n}>{n}</li>)}
            </ul>
          )}

          <div>
            <div className="import-summary" style={{ marginBottom: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
              <span>
                {imp.chapters.length} {plural(imp.chapters.length, 'глава', 'главы', 'глав')} · {totalWords.toLocaleString('ru-RU')} {plural(totalWords, 'слово', 'слова', 'слов')}
              </span>
              {imp.isCustomized && (
                <button
                  type="button"
                  className="import-chapter-row__act"
                  disabled={state.kind === 'creating'}
                  onClick={() => {
                    focusAfterRef.current = 'mode';
                    setExpandedSplitIndex(null);
                    imp.resetSplits();
                  }}
                  title="Вернуть исходную разбивку файла"
                >
                  Сбросить правки
                </button>
              )}
            </div>
            {longChapters > 0 && (
              <p className="import-notices import-notices--text">
                {longChapters === 1 ? 'Одна глава длиннее' : 'Есть главы длиннее'} {LONG_CHAPTER.toLocaleString('ru-RU')} слов. Набирать текст в {longChapters === 1 ? 'ней' : 'них'} будет
                медленно, особенно на телефоне. Разделите текст кнопкой «Разрезать…» в списке глав.
              </p>
            )}
            <ol className="import-chapters" aria-label="Найденные главы" ref={listRef}>
              {imp.chapters.map((c, i) => {
                const isExpanded = expandedSplitIndex === i;
                const previews = isExpanded ? getChapterParagraphPreviews(c.html) : [];

                return (
                  <li key={`import-ch-${i}-${c.title}`} className="import-chapter-row-container">
                    <div className="import-chapter-row">
                      <span className="import-chapter-row__num">{i + 1}</span>
                      <span className="import-chapter-row__title" title={c.title}>
                        {c.title}
                      </span>
                      <span className="import-chapter-row__words">{c.words.toLocaleString('ru-RU')}</span>
                      <span className="import-chapter-row__acts">
                        {i > 0 && (
                          <button
                            type="button"
                            className="import-chapter-row__act"
                            disabled={state.kind === 'creating'}
                            aria-label={`Объединить главу «${c.title}» с предыдущей`}
                            title="Объединить с предыдущей главой"
                            onClick={() => {
                              focusAfterRef.current = i - 1;
                              setExpandedSplitIndex(null);
                              imp.mergeWithPrevious(i);
                            }}
                          >
                            ↑ Объединить с предыдущей
                          </button>
                        )}
                        <button
                          type="button"
                          className="import-chapter-row__act"
                          disabled={state.kind === 'creating'}
                          aria-expanded={isExpanded}
                          aria-controls={`import-split-panel-${i}`}
                          aria-label={`Разрезать главу «${c.title}»`}
                          title="Разрезать главу"
                          onClick={() => setExpandedSplitIndex(isExpanded ? null : i)}
                        >
                          {isExpanded ? 'Свернуть' : 'Разрезать…'}
                        </button>
                      </span>
                    </div>

                    {isExpanded && (
                      <div
                        id={`import-split-panel-${i}`}
                        className="import-split-panel"
                        role="region"
                        aria-label={`Разрезка главы «${c.title}»`}
                      >
                        <div className="import-split-panel__hint">
                          Выберите место, где разделить главу на две части:
                        </div>
                        {previews.length > 1 ? (
                          <div className="import-split-list">
                            {previews.map((p, pIdx) => (
                              <div key={p.index} className="import-split-block">
                                <div className="import-split-p">
                                  <span className="import-split-p__num">{pIdx + 1}.</span>{' '}
                                  {p.text.length > 180 ? `${p.text.slice(0, 180)}…` : p.text}
                                </div>
                                {pIdx < previews.length - 1 && (
                                  <div className="import-split-divider">
                                    <button
                                      type="button"
                                      className="import-split-cut-btn"
                                      disabled={state.kind === 'creating'}
                                      aria-label={`Разрезать главу «${c.title}» перед абзацем ${pIdx + 2}`}
                                      onClick={() => {
                                        focusAfterRef.current = i + 1;
                                        imp.splitChapterAtParagraph(i, pIdx + 1);
                                        setExpandedSplitIndex(null);
                                      }}
                                    >
                                      ✂ Разрезать здесь
                                    </button>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="import-split-single">
                            <div className="import-split-p">
                              {previews[0]?.text
                                ? previews[0].text.length > 200
                                  ? `${previews[0].text.slice(0, 200)}…`
                                  : previews[0].text
                                : 'Текст главы'}
                            </div>
                            <div className="import-split-divider">
                              <button
                                type="button"
                                className="import-split-cut-btn"
                                disabled={state.kind === 'creating'}
                                aria-label={`Разрезать главу «${c.title}» пополам`}
                                onClick={() => {
                                  const textLen = (previews[0]?.text ?? '').length;
                                  const half = Math.max(1, Math.floor(textLen / 2));
                                  focusAfterRef.current = i + 1;
                                  imp.splitChapterAtOffset(i, half);
                                  setExpandedSplitIndex(null);
                                }}
                              >
                                ✂ Разрезать здесь (пополам)
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        </>
      )}

      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        {state.kind === 'preview' && (
          <button type="button" className="btn btn--ghost" onClick={reset}>Другой файл</button>
        )}
        <button type="button" className="btn btn--ghost" onClick={close} disabled={state.kind === 'creating'}>Отмена</button>
        {(state.kind === 'preview' || state.kind === 'creating') && (
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void imp.create()}
            disabled={busy || !imp.chapters.length || !imp.title.trim()}
            style={{ display: 'flex', alignItems: 'center', gap: 6 }}
          >
            {state.kind === 'creating' && <span className="btn-spinner" />}
            {state.kind === 'creating' ? 'Создаём…' : 'Создать книгу'}
          </button>
        )}
      </div>
    </Dialog>
    <ConfirmDialog
      open={isOpen && confirmDiscard}
      message={'Закрыть импорт?\nПравки глав и названия пропадут, файл придётся выбрать заново.'}
      confirmLabel="Закрыть"
      onConfirm={close}
      onCancel={() => setConfirmDiscard(false)}
    />
    </>
  );
}
