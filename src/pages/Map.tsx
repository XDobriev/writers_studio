import { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useErrorState } from '../lib/useErrorState';
import { ErrorBanner } from '../components/ErrorBanner';
import { useResponsive } from '../lib/useResponsive';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { BookNotFound } from '../components/BookNotFound';
import { isBookNotFound } from '../lib/errors';
import { BookLoadError } from '../components/BookLoadError';
import { WithMode, Sidebar } from '../components/Chrome';
import { Icon, type IconName } from '../components/Icon';
import { MobileSidebarDrawer } from '../components/MobileSidebarDrawer';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { deleteQuestion } from '../lib/displayQuote';
import { MapStyleModal } from '../components/MapStyleModal';
import { LinkedEvents } from '../components/LinkedEvents';
import { WorldMap } from '../components/WorldMap';
import { useHoldFocusWhileDisabled } from '../lib/useModalFocus';
import { useAuth } from '../lib/auth';
import { isBookOwner } from '../lib/collaborators';
import { getMapTemplate } from '../lib/mapTemplates';
import { generateMapPngBuffer, triggerMapDownload } from '../lib/mapExport';
import { useBook, useLocations, useConnections, useStamps } from '../lib/queries';
import {
  STAMP_LABELS, STAMP_SVG, STAMP_TYPES,
  type StampType,
} from '../lib/mapStamps';
import { useMapMutations } from '../lib/useMapMutations';
import { useLocationChapters } from '../lib/useLocationChapters';

const NO_LOCATIONS: never[] = [];

export type MapMode = 'place' | 'connect' | 'pan' | 'stamp';

export default function MapScreen() {
  const { id: bookId } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { isMobile, isNarrow } = useResponsive();

  const { data: book, error: bookError } = useBook(bookId);
  // Фон и шаблон карты хранятся в books: менять их может только владелец.
  const isOwner = isBookOwner(book, user?.id);
  const { data: locations, error: locErr } = useLocations(bookId);
  const { data: connections, error: connErr } = useConnections(bookId);
  const { data: stamps = [] } = useStamps(bookId);
  const navigate = useNavigate();
  const [search] = useSearchParams();
  // `loc` — ссылка «Места в главе» из редактора: карта открывается с выбранной локацией.
  const initialLocationId = search.get('loc');
  const { byLocation: chaptersByLocation } = useLocationChapters(bookId, locations ?? NO_LOCATIONS);
  const [selectedStampType, setSelectedStampType] = useState<StampType>('mountain');

  const { error: mutationError, setError, clearError, clearFailure } = useErrorState();
  const [bgModalOpen, setBgModalOpen] = useState(false);
  // Сбой фонового обновления не прячет карту: описание места в этот момент могут править
  const queryError = ((book ? null : bookError) ?? (locations ? null : locErr) ?? (connections ? null : connErr));

  const [mode, setMode] = useState<MapMode>('place');
  // Имя запоминаем вместе с id: на время запроса место уже убрано из списка, а вопрос ещё на экране.
  const [locToDelete, setLocToDelete] = useState<{ id: string; name: string } | null>(null);
  const [connToDelete, setConnToDelete] = useState<{ id: string; label: string } | null>(null);

  const tbRef = useRef<HTMLDivElement>(null);
  const [tbOverflowing, setTbOverflowing] = useState(false);
  const checkTbOverflow = useCallback(() => {
    const el = tbRef.current;
    if (el) setTbOverflowing(el.scrollWidth > el.clientWidth + 1);
  }, []);
  useEffect(() => {
    const el = tbRef.current;
    if (!el) return;
    checkTbOverflow();
    const ro = new ResizeObserver(checkTbOverflow);
    ro.observe(el);
    return () => ro.disconnect();
  }, [checkTbOverflow]);
  // `.tb` растянут во всю ширину без гарантированного зазора у правого края
  // (кнопка «Скачать PNG» стоит впритык) — та же ловушка, что была со StatusBar
  // (bf51482): always-render fade лёг бы поверх кнопки на десктопе. Поэтому
  // условный рендер по реальному overflow, а не blend-в-фон трюк.
  useEffect(() => {
    checkTbOverflow();
  });

  const fileInputRef = useRef<HTMLInputElement>(null);

  const {
    onCreate, onUpdate, onPatchLocal, onDeleteConfirmed,
    onCreateStamp, onUpdateStamp, onDeleteStamp,
    onCreateConnection, onUpdateConnection, onDeleteConnection,
    onFileChange, onTemplateChange, onRemoveBg,
  } = useMapMutations({ bookId, userId: user?.id, locations, selectedStampType, setError, clearFailure });

  const onDelete = useCallback((id: string) => {
    setLocToDelete({ id, name: locations?.find((l) => l.id === id)?.name ?? '' });
  }, [locations]);

  // ── Export PNG ───────────────────────────────────────────────────────────

  const [exportBusy, setExportBusy] = useState(false);
  const [sbOpen, setSbOpen] = useState(false);
  useHoldFocusWhileDisabled(!!book && !!locations && !!connections, tbRef); // «Скачать PNG» отключена, пока карта рисуется

  const onExportPng = useCallback(async () => {
    if (!book || !locations || !connections) return;
    setExportBusy(true);
    clearError();
    try {
      const buffer = await generateMapPngBuffer(book, locations, connections, stamps);
      triggerMapDownload(buffer, book.title);
    } catch (e) {
      setError(e);
    } finally {
      setExportBusy(false);
    }
  }, [book, locations, connections, stamps, setError, clearError]);

  // ── Guards ───────────────────────────────────────────────────────────────

  if (!bookId) return <Navigate to="/books" replace />;
  if (isBookNotFound(bookError)) return <BookNotFound />;

  if (queryError) return <BookLoadError error={queryError} backTo={`/books/${bookId}`} backLabel="К книге" />;

  if (!book || locations === undefined || connections === undefined) {
    return (
      <div className="as page-fill--center">
        <div className="page-spinner" />
      </div>
    );
  }

  const modeButtons: { value: MapMode; icon: IconName; label: string }[] = [
    { value: 'place',   icon: 'pin',      label: 'Место' },
    { value: 'connect', icon: 'route',    label: 'Связь' },
    { value: 'pan',     icon: 'move',     label: 'Перемещение' },
    { value: 'stamp',   icon: 'mountain', label: 'Рельеф' },
  ];

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }} style={{ height: '100dvh' }}>
    <WithMode>
      {/* Hidden file input — единственный экземпляр */}
      <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }} onChange={onFileChange} />

      <div className="as as-app as-app--no-right" style={{ gridTemplateColumns: isMobile ? '1fr' : undefined, gridTemplateRows: '1fr' }}>

        {/* Sidebar */}
        {!isMobile && (
          <Sidebar book={book} subtitle={`карта мира · ${locations.length} лок.`}><></></Sidebar>
        )}

        <main style={{ display: 'flex', flexDirection: 'column', background: 'var(--bg)', overflow: 'hidden', height: '100%', minHeight: 0 }}>

          {/* Toolbar. Обёрнут в position:relative — режимные кнопки теперь видны и на
              мобилке (раньше были полностью скрыты !isMobile, недостижимые connect/stamp
              режимы), из-за чего `.tb` может переполняться на узких экранах. Fade у края
              рендерится условно по tbOverflowing (см. ниже) — не blend-трюк, т.к. кнопка
              «Скачать PNG» стоит впритык к правому краю на десктопе. */}
          <div style={{ position: 'relative', flexShrink: 0 }}>
          <div className="tb map-tb" ref={tbRef}>
            <div className="map-tb__grp">
              {isMobile && (
                <button type="button" className="tb-btn" onClick={() => setSbOpen(true)} title="Навигация" aria-label="Навигация" style={{ flexShrink: 0 }}>
                  <Icon name="panel" size={16} />
                </button>
              )}
              {/* На узком экране подпись вытолкнула бы за край «Рельеф», «Стиль карты» и «Скачать PNG». */}
              <span className={isNarrow ? 'sr-only' : undefined} style={{ font: '500 var(--fs-ui) var(--font-ui)', color: 'var(--ink)', flexShrink: 0 }}>
                Карта мира
              </span>
              {!isNarrow && <span className="tb-sep" />}
              <div className="tb-grp" style={{ border: '1px solid var(--border)', borderRadius: 7, overflow: 'hidden', flexShrink: 0 }}>
                {modeButtons.map(m => (
                  <button
                    key={m.value}
                    type="button"
                    onClick={() => setMode(m.value)}
                    className={'tb-btn' + (mode === m.value ? ' tb-btn--on' : '')}
                    aria-pressed={mode === m.value}
                    title={m.label}
                    aria-label={m.label}
                    style={{ borderRadius: 0 }}
                  >
                    <Icon name={m.icon} size={14} />
                  </button>
                ))}
              </div>
            </div>

            <div className="map-tb__grp">
              {isOwner && (
                <button
                  className="btn btn--ghost"
                  onClick={() => setBgModalOpen(true)}
                  aria-label="Стиль карты"
                  style={{ fontSize: 'var(--fs-sm)', padding: '3px 10px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, flexShrink: 0 }}
                >
                  <Icon name="image" size={14} />
                  {!isMobile && <span>Фон</span>}
                </button>
              )}
              <button
                className="btn btn--ghost"
                onClick={() => { void onExportPng(); }}
                disabled={exportBusy}
                aria-label="Скачать PNG"
                style={{ fontSize: 'var(--fs-sm)', padding: '3px 10px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, flexShrink: 0 }}
              >
                {exportBusy ? <span className="btn-spinner" /> : <Icon name="download" size={14} />}
                {!isMobile && <span>{exportBusy ? 'Генерация…' : 'PNG'}</span>}
              </button>
            </div>
          </div>
          {tbOverflowing && (
            <div aria-hidden style={{
              position: 'absolute', right: 0, top: 0, bottom: 0, width: 40,
              pointerEvents: 'none',
              background: 'linear-gradient(to right, transparent, var(--bg))',
            }} />
          )}
          </div>

          <AnimatePresence>
            {mode === 'stamp' && (
              <motion.div
                key="stamp-strip"
                initial={{ clipPath: 'inset(0 0 100% 0)', opacity: 0 }}
                animate={{ clipPath: 'inset(0 0 0% 0)', opacity: 1 }}
                exit={{ clipPath: 'inset(0 0 100% 0)', opacity: 0 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                style={{ overflow: 'hidden', flexShrink: 0 }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: '5px 14px', borderBottom: '1px solid var(--border-soft)', background: 'var(--bg-deep)', overflowX: 'auto', scrollbarWidth: 'none' }}>
                  <span style={{ font: '500 var(--fs-tiny) var(--font-mono)', color: 'var(--ink-4)', letterSpacing: '0.12em', textTransform: 'uppercase', marginRight: 8, flexShrink: 0 }}>Тип</span>
                  {STAMP_TYPES.map(type => (
                    <button
                      key={type}
                      type="button"
                      className={'map-strip-btn' + (selectedStampType === type ? ' map-strip-btn--on' : '')}
                      onClick={() => setSelectedStampType(type)}
                      title={STAMP_LABELS[type]}
                      aria-pressed={selectedStampType === type}
                    >
                      <svg width="18" height="14" viewBox="0 0 40 32" style={{ flexShrink: 0 }}>
                        <g dangerouslySetInnerHTML={{ __html: STAMP_SVG[type] }} />
                      </svg>
                      <span style={{ font: '400 var(--fs-meta) var(--font-ui)', color: selectedStampType === type ? 'var(--ink)' : 'var(--ink-3)', whiteSpace: 'nowrap' }}>
                        {STAMP_LABELS[type]}
                      </span>
                    </button>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {mutationError && (
            <ErrorBanner message={mutationError} onDismiss={clearError} style={{ margin: '8px 16px 0', flexShrink: 0 }} />
          )}
          {/* Canvas */}
          <div style={{ flex: 1, minHeight: 0, position: 'relative', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <WorldMap
              locations={locations}
              connections={connections}
              bgUrl={book.map_bg_url ?? null}
              template={book.map_template}
              mode={mode}
              onModeChange={setMode}
              onUpdate={onUpdate}
              onPatchLocal={onPatchLocal}
              onCreate={onCreate}
              onDelete={onDelete}
              onCreateConnection={onCreateConnection}
              onDeleteConnection={(id) => setConnToDelete({ id, label: connections.find((c) => c.id === id)?.label.trim() ?? '' })}
              onUpdateConnection={onUpdateConnection}
              stamps={stamps}
              onCreateStamp={(x, y) => { void onCreateStamp(x, y); }}
              onUpdateStamp={onUpdateStamp}
              onDeleteStamp={(id) => { void onDeleteStamp(id); }}
              chaptersByLocation={chaptersByLocation}
              onOpenChapter={(chapterId) => navigate(`/books/${bookId}/editor?chapter=${chapterId}`)}
              initialSelectedId={initialLocationId}
              renderLinks={(locationId) => <LinkedEvents bookId={bookId} locationId={locationId} />}
            >
              {/* Слой пропускает клики к холсту: тот сам переводит точку клика в доли 0–1.
                  Сама карточка клики ловит, поэтому при расстановке рельефа её нет. */}
              {!book.map_bg_url && locations.length === 0 && stamps.length === 0 && mode !== 'stamp' && (
                <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none', zIndex: 5 }}>
                  <div
                    onPointerDown={e => e.stopPropagation()}
                    style={{
                      pointerEvents: 'auto',
                      cursor: 'default',
                      background: 'var(--bg)',
                      border: '1px solid var(--border)',
                      borderRadius: 'var(--r-4)',
                      padding: isMobile ? '24px 20px' : '32px 40px',
                      width: isMobile ? 'calc(100% - 48px)' : undefined,
                      maxWidth: 380,
                      textAlign: 'center',
                      boxShadow: 'var(--shadow-modal)',
                    }}
                  >
                    <div aria-hidden="true" style={{ display: 'flex', justifyContent: 'center', color: 'var(--ink-3)', marginBottom: 12 }}>
                      <Icon name="map" size={28} />
                    </div>
                    <div style={{ font: '500 var(--fs-lg) var(--font-serif)', color: 'var(--ink)', marginBottom: 8 }}>
                      Карта мира ждёт
                    </div>
                    <p style={{ font: '400 var(--fs-sm)/1.7 var(--font-ui)', color: 'var(--ink-3)', margin: '0 0 20px' }}>
                      Выберите стиль карты и расставьте локации пинами. Или загрузите свой фон из <strong style={{ color: 'var(--ink-2)' }}>Inkarnate</strong>.
                    </p>
                    {isOwner && (
                      <button
                        className="btn"
                        style={{ width: '100%', justifyContent: 'center', display: 'flex', gap: 6, marginBottom: 10 }}
                        onClick={() => setBgModalOpen(true)}
                      >
                        <Icon name="image" size={14} /> Выбрать стиль карты
                      </button>
                    )}
                    <div style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-4)', lineHeight: 1.6 }}>
                      или нажмите на любую точку, чтобы сразу добавить локацию
                    </div>
                  </div>
                </div>
              )}
            </WorldMap>
          </div>
        </main>
      </div>

      {/* Background / Template modal */}
      <MapStyleModal
        open={bgModalOpen}
        onClose={() => setBgModalOpen(false)}
        activeTemplateId={getMapTemplate(book.map_template)}
        hasCustomBg={!!book.map_bg_url}
        bgUrl={book.map_bg_url ?? null}
        onSelectTemplate={(id) => { void onTemplateChange(id); setBgModalOpen(false); }}
        onPickFile={() => { setBgModalOpen(false); fileInputRef.current?.click(); }}
        onRemoveBg={async () => { await onRemoveBg(); setBgModalOpen(false); }}
      />

      <ConfirmDialog
        open={!!locToDelete}
        message={deleteQuestion('локацию', locToDelete?.name)}
        onConfirm={async () => { await onDeleteConfirmed(locToDelete!.id); setLocToDelete(null); }}
        onCancel={() => setLocToDelete(null)}
      />

      <ConfirmDialog
        open={!!connToDelete}
        message={`Удалить связь${connToDelete?.label ? ` «${connToDelete.label}»` : ''}? Места останутся на карте. Действие нельзя отменить.`}
        onConfirm={async () => { await onDeleteConnection(connToDelete!.id); setConnToDelete(null); }}
        onCancel={() => setConnToDelete(null)}
      />

      <MobileSidebarDrawer
        open={sbOpen}
        onClose={() => setSbOpen(false)}
        book={book}
        subtitle={`карта мира · ${locations.length} лок.`}
      >
        <div style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ font: '500 var(--fs-label) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.14em', textTransform: 'uppercase' }}>Режим</div>
          {modeButtons.map(m => (
            <button
              key={m.value}
              type="button"
              onClick={() => { setMode(m.value); setSbOpen(false); }}
              className={'sb-item' + (mode === m.value ? ' sb-item--on' : '')}
              aria-pressed={mode === m.value}
              style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }}
            >
              <Icon name={m.icon} size={14} />
              <span className="sb-item-title">{m.label}</span>
            </button>
          ))}
        </div>
      </MobileSidebarDrawer>
    </WithMode>
    </motion.div>
  );
}
