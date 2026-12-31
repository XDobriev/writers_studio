import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useErrorState } from '../lib/useErrorState';
import { useAuth } from '../lib/auth';
import { getPlanLimits, markFirstExport } from '../lib/profiles';
import {
  useBook,
  useBookContentCounts,
  useChapters,
  useAllCharacters,
  useConnections,
  useImageChapterIds,
  useLocations,
  useNotes,
  useProfile,
  useSeries,
  useStamps,
  QUERY_KEYS,
} from '../lib/queries';
import { UpgradePrompt } from '../components/UpgradePrompt';
import { ErrorBanner } from '../components/ErrorBanner';
import { BookLoadError } from '../components/BookLoadError';
import { ToggleRow } from '../components/ToggleRow';
import { Icon } from '../components/Icon';
import { BookArchiveCard } from '../components/BookArchiveCard';
import { BookExportPreview } from '../components/BookExportPreview';
import { isImageUrl } from '../components/CoverPicker';
import { listChapters } from '../lib/chapters';
import { failedToLoad } from '../lib/errors';
import { readDraft } from '../lib/chapterDrafts';
import { isBookOwner } from '../lib/collaborators';
import { listAllCharacters } from '../lib/characters';
import { waitForOutbox } from '../lib/outboxWait';
import { generateMapPngBuffer } from '../lib/mapExport';
import { plural } from '../lib/i18n';
import { todayLocalISODate } from '../lib/dates';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import { focusMenu, onMenuKeyDown } from '../lib/menuKeys';
import { useFocusIfLost, useHoldFocusWhileDisabled } from '../lib/useModalFocus';
import { type Book } from '../lib/supabase';
import { useBookMutations } from '../lib/useBookMutations';
import {
  type Appendix,
  type Format,
  type ParagraphStyle,
  type BuildOpts,
  loadChapterImages,
  type CoverData,
  LANGUAGES,
  FORMAT_MAIN,
  FORMAT_TEXT,
  FORMAT_EXT,
  PRO_FORMATS,
  LAYOUT_FORMATS,
  slugify,
  triggerDownload,
  downloadText,
  buildHtmlDoc,
  buildMarkdownDoc,
  buildMarkdownZip,
  hasChapterImages,
  buildTextDoc,
  buildCharactersAppendix,
  buildLocationsAppendix,
  fetchCoverData,
  toEbookCover,
  estimateSize,
} from '../lib/export';
import { buildFb2Doc, FB2_MIME } from '../lib/exportFb2';
import { type PdfPageSize } from '../lib/exportPdf';

export default function Export() {
  const { id: bookId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const bookMutations = useBookMutations();

  const { data: profile } = useProfile(user?.id);
  const limits = getPlanLimits(profile);
  const [showUpgrade, setShowUpgrade] = useState(false);
  const [viewTab, setViewTab] = useState<'settings' | 'preview'>('settings');

  const { data: book, error: bookError } = useBook(bookId);
  const { data: chapters, error: chaptersError } = useChapters(bookId);
  const { data: characters = [] } = useAllCharacters(bookId);
  const notesQuery = useNotes(bookId);
  const locationsQuery = useLocations(bookId);
  const connectionsQuery = useConnections(bookId);
  const stampsQuery = useStamps(bookId);
  const { data: notes = [] } = notesQuery;
  const { data: mapLocations = [] } = locationsQuery;
  const { data: mapConnections = [] } = connectionsQuery;
  const { data: mapStamps = [] } = stampsQuery;
  const { data: counts } = useBookContentCounts(bookId);
  const { data: seriesList } = useSeries(user?.id);
  const loadError = (bookError ?? chaptersError) as Error | null;

  const [includeMap, setIncludeMap] = useState(false);
  const { error, setError, clearError } = useErrorState();
  const [authorName, setAuthorName] = useState('');
  // Значение, которым поле предзаполнено: в книгу пишем, только если автор его поменял.
  const authorInitial = useRef<string | null>(null);

  // Пока автор не выбрал сам: на Free — доступный формат, а не замок первым делом (D-24).
  const [pickedFormat, setFormat] = useState<Format | null>(null);
  const format: Format = pickedFormat ?? (limits.canExportRich ? 'epub' : 'html');
  const [doneOnly, setDoneOnly] = useState(false);
  const [includeChapterTitles, setIncludeChapterTitles] = useState(true);
  const [includeTitlePage, setIncludeTitlePage] = useState(true);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [includeCharacters, setIncludeCharacters] = useState(false);
  const [includeLocations, setIncludeLocations] = useState(false);
  const [includeLocationRole, setIncludeLocationRole] = useState(false);
  const [language, setLanguage] = useState('ru-RU');
  const [langOpen, setLangOpen] = useState(false);
  const [langPos, setLangPos] = useState({ top: 0, left: 0, width: 0 });
  const langBtnRef = useRef<HTMLButtonElement>(null);
  const [paragraphStyle, setParagraphStyle] = useState<ParagraphStyle>(() => {
    const s = localStorage.getItem('export-paragraph-style');
    return (s === 'indent' || s === 'spacing' || s === 'both') ? s : 'indent';
  });
  const [busy, setBusy] = useState(false);
  const [pdfPageSize, setPdfPageSize] = useState<PdfPageSize>('a5');

  // «Скачать» и «Скачать архив» отключены, пока файл собирается, а «Повторить» после удачи исчезает.
  const dialogRef = useRef<HTMLDivElement>(null);
  const togglesRef = useRef<HTMLDivElement>(null);
  useHoldFocusWhileDisabled(!!book && !!chapters, dialogRef);

  const closeLang = useCallback(() => setLangOpen(false), []);
  useEscapeToClose(langOpen, closeLang);

  useEffect(() => {
    if (!book) return;
    const meta = user?.user_metadata ?? {};
    const profileName = (profile?.display_name?.trim() || meta.full_name || meta.name || meta.first_name || '') as string;
    const nextInitial = book.author || profileName;
    if (authorInitial.current === null) {
      authorInitial.current = nextInitial;
      setAuthorName(nextInitial);
    } else if (!book.author && authorName === authorInitial.current && nextInitial !== authorInitial.current) {
      authorInitial.current = nextInitial;
      setAuthorName(nextInitial);
    }
  }, [book, user, profile?.display_name, authorName]);

  const close = useCallback(() => {
    navigate(bookId ? `/books/${bookId}` : '/books');
  }, [bookId, navigate]);

  const selectedChapters = useMemo(() => {
    if (!chapters) return [];
    const list = doneOnly ? chapters.filter((c) => c.status === 'done') : chapters;
    return [...list].sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at));
  }, [chapters, doneOnly]);

  const totalWords = useMemo(() => selectedChapters.reduce((s, c) => s + c.words, 0), [selectedChapters]);

  const { data: imageChapterIds } = useImageChapterIds(bookId, format === 'md');
  const zipped = format === 'md' && selectedChapters.some((c) => imageChapterIds?.includes(c.id));
  const baseName = useMemo(() => (book ? `${slugify(book.title)}-${todayLocalISODate()}` : ''), [book]);
  const filename = baseName && `${baseName}.${zipped ? 'zip' : FORMAT_EXT[format]}`;

  const series = useMemo(() => {
    if (!book?.series_id) return undefined;
    const s = seriesList?.find((x) => x.id === book.series_id);
    return s ? { name: s.title, number: book.series_order } : undefined;
  }, [book, seriesList]);

  // Не пришло — не значит «пусто»: иначе автор выгрузит книгу без заметок, решив, что их нет.
  const mapQueries = [locationsQuery, connectionsQuery, stampsQuery];
  const mapFailed = mapQueries.some(failedToLoad);
  const mapReady = !mapFailed && !mapQueries.some((q) => q.isPending);
  const failedQueries = [notesQuery, ...mapQueries].filter(failedToLoad);
  const failedNames = [failedToLoad(notesQuery) && 'заметки', failedToLoad(locationsQuery) && 'локации', mapFailed && 'карта мира'].filter(Boolean).join(', ');
  const retrying = failedQueries.some((q) => q.isFetching);
  useFocusIfLost(failedQueries.length > 0, () => togglesRef.current?.querySelector('input'));
  const emptyHint = (query: { data?: unknown; errorUpdateCount: number; isPending: boolean; isPaused: boolean }, none: string) =>
    failedToLoad(query) ? '— не загрузились' : query.isPending ? (query.isPaused ? '— нет сети' : '— загружаем…') : none;
  const hasMapContent = mapReady && !!(book?.map_bg_url || mapLocations.some((l) => l.x != null));
  const characterCount = counts?.characters ?? characters.length;
  const locationCount = mapLocations.length;
  const showRoleToggle = includeLocations && mapLocations.some((l) => l.role.trim());
  const chapterNotesCount = notes.filter((n) => n.chapter_id).length;
  const bookNotesCount = notes.length - chapterNotesCount;

  const isProFormat = PRO_FORMATS.includes(format);
  const isProLocked = !limits.canExportRich && isProFormat;

  const onDownload = useCallback(async () => {
    if (!book || !bookId) return;
    if (isProLocked) {
      setShowUpgrade(true);
      return;
    }
    if (selectedChapters.length === 0) { setError('Нет глав для экспорта.'); return; }
    // Для PDF открываем окно синхронно — до любого await — чтобы не потерять user gesture
    let pdfWindow: Window | null = null;
    if (format === 'pdf') {
      pdfWindow = window.open('', '_blank');
      if (!pdfWindow) {
        setError('Браузер заблокировал открытие вкладки. Разрешите всплывающие окна для этого сайта.');
        return;
      }
    }
    setBusy(true);
    clearError();
    const trimmedAuthor = authorName.trim();
    const bookWithAuthor: Book = { ...book, author: trimmedAuthor || book.author };
    const selectedIds = new Set(selectedChapters.map((c) => c.id));
    try {
      // До чтения с сервера: правка, ушедшая между двумя запросами, в файл уже попадёт.
      const queued = new Set((await waitForOutbox(bookId, (item) =>
        (item.kind === 'chapter_create' || item.kind === 'chapter_update') && selectedIds.has(item.entityId)))
        .map((item) => item.entityId));
      const [full, charactersList] = await Promise.all([
        listChapters(bookId),
        includeCharacters && characterCount > 0 ? listAllCharacters(bookId) : Promise.resolve([]),
      ]);
      const unsent = selectedChapters.find((c) => {
        const draft = readDraft(c.id);
        return queued.has(c.id) || (draft !== null && draft.content !== full.find((f) => f.id === c.id)?.content);
      });
      if (unsent) {
        throw new Error(`Последние правки главы «${unsent.title.trim() || 'Без названия'}» ещё не дошли до сервера, и в файл они не попали бы. Откройте её в редакторе, дождитесь сохранения и повторите.`);
      }
      const chaptersWithContent = full
        .filter((c) => selectedIds.has(c.id))
        .sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at));

      const appendices: Appendix[] = [];
      if (includeCharacters) {
        const a = buildCharactersAppendix(charactersList);
        if (a) appendices.push(a);
      }
      if (includeLocations) {
        const a = buildLocationsAppendix(mapLocations, { includeRole: includeLocationRole });
        if (a) appendices.push(a);
      }

      let coverData: CoverData | undefined;
      if (bookWithAuthor.cover && isImageUrl(bookWithAuthor.cover) && format !== 'pdf') {
        const raw = await fetchCoverData(bookWithAuthor.cover);
        coverData = format === 'epub' || format === 'fb2' ? await toEbookCover(raw) : raw;
      }
      let mapImageData: ArrayBuffer | undefined;
      if (includeMap && hasMapContent && LAYOUT_FORMATS.includes(format)) {
        try {
          mapImageData = await generateMapPngBuffer(book, mapLocations, mapConnections, mapStamps);
        } catch { /* skip map on error */ }
      }
      // Картинки глав нужны всем форматам с иллюстрациями; PDF печатает по URL, TXT текстовый.
      const chapterImages = format === 'pdf' || format === 'txt'
        ? undefined
        : await loadChapterImages(chaptersWithContent, format === 'docx' || format === 'epub' || format === 'fb2');
      const opts: BuildOpts = {
        includeChapterTitles, includeTitlePage, language, includeNotes, notes, paragraphStyle,
        cover: coverData, mapImage: mapImageData, chapterImages, appendices, series,
      };

      if (format === 'docx') {
        const { buildDocxBlob } = await import('../lib/exportDocx');
        triggerDownload(await buildDocxBlob(bookWithAuthor, chaptersWithContent, opts), filename);
      } else if (format === 'epub') {
        const { buildEpubBlob } = await import('../lib/exportEpub');
        triggerDownload(await buildEpubBlob(bookWithAuthor, chaptersWithContent, opts), filename);
      } else if (format === 'fb2') {
        downloadText(buildFb2Doc(bookWithAuthor, chaptersWithContent, opts), FB2_MIME, filename);
      } else if (format === 'html') {
        downloadText(buildHtmlDoc(bookWithAuthor, chaptersWithContent, opts), 'text/html', filename);
      } else if (format === 'md') {
        // Архив или один файл решает сам текст, а не то, что экран знал до скачивания.
        if (hasChapterImages(chaptersWithContent)) {
          const { blob, missing } = await buildMarkdownZip(bookWithAuthor, chaptersWithContent, opts, `${baseName}.md`);
          triggerDownload(blob, `${baseName}.zip`);
          if (missing) setError(`Не удалось скачать картинок: ${missing}. В файле вместо них остались ссылки. Картинки с других сайтов не скачиваются; загруженные вами можно попробовать выгрузить ещё раз.`);
        } else {
          downloadText(buildMarkdownDoc(bookWithAuthor, chaptersWithContent, opts), 'text/markdown', `${baseName}.md`);
        }
      } else if (format === 'pdf' && pdfWindow) {
        const { openPrintPdf } = await import('../lib/exportPdf');
        openPrintPdf(pdfWindow, bookWithAuthor, chaptersWithContent, {
          pageSize: pdfPageSize,
          includeChapterTitles,
          includeTitlePage,
          authorName: trimmedAuthor,
          language,
          includeNotes,
          notes,
          appendices,
        });
      } else {
        downloadText(buildTextDoc(bookWithAuthor, chaptersWithContent, opts), 'text/plain', filename);
      }
    } catch (e) {
      pdfWindow?.close();
      setError(e);
      setBusy(false);
      return;
    }
    // Файл уже выгружен — сбои ниже не должны выглядеть как «ошибка экспорта».
    if (user && !profile?.first_export_at) {
      try {
        await markFirstExport(user.id);
        void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile(user.id) });
      } catch { /* silent: шаг онбординга, не экспорт */ }
    }
    const nextAuthor = trimmedAuthor || null;
    if (trimmedAuthor !== (authorInitial.current ?? '').trim() && nextAuthor !== (book.author ?? null)) {
      try {
        await bookMutations.update(bookId, { author: nextAuthor });
        authorInitial.current = trimmedAuthor;
      } catch { /* silent */ }
    }
    setBusy(false);
  }, [book, bookId, authorName, selectedChapters, format, isProLocked, includeChapterTitles, includeTitlePage,
      includeNotes, notes, language, paragraphStyle, baseName, filename, includeMap, hasMapContent, mapLocations, mapConnections,
      mapStamps, includeCharacters, includeLocations, includeLocationRole, characterCount, series,
      pdfPageSize, setError, clearError, user, profile?.first_export_at, queryClient, bookMutations]);

  if (!bookId) return <Navigate to="/books" replace />;

  if (loadError && (!book || !chapters)) return <BookLoadError error={loadError} backTo={`/books/${bookId}`} backLabel="К книге" />;

  if (!book || !chapters) {
    return (
      <div className="as" style={{ minHeight: '100vh', background: 'var(--bg-deep)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div className="page-spinner" />
      </div>
    );
  }

  const doneCnt = chapters.filter((c) => c.status === 'done').length;
  const downloadLabel = busy
    ? 'Генерация…'
    : isProLocked
    ? 'Скачать (Pro)'
    : format === 'pdf'
    ? 'Открыть PDF'
    : `Скачать ${FORMAT_MAIN.find((f) => f.value === format)?.label ?? format.toUpperCase()}`;

  return (
    <div className="as export-page">
      <div ref={dialogRef} className="export-dialog" style={{ maxWidth: 'min(1100px, calc(100vw - 32px))' }}>

        {/* Header */}
        <div className="export-header">
          <div className="export-header__title">
            <div style={{ font: '500 var(--fs-label) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.16em', textTransform: 'uppercase', marginBottom: 4 }}>
              Экспорт книги · {totalWords.toLocaleString('ru-RU')} {plural(totalWords, 'слово', 'слова', 'слов')}
            </div>
            {/* Две строки: длинное название занимало на телефоне половину окна. Целиком оно ниже, в «Метаданных». */}
            <h2 style={{ font: '600 var(--fs-xl) var(--font-serif)', letterSpacing: '-0.01em', color: 'var(--ink)', overflowWrap: 'anywhere', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
              {book.title}
            </h2>
          </div>

          {/* View switcher tabs for narrow screens */}
          <div className="export-view-tabs" role="tablist" aria-label="Вид экспорта">
            <button
              type="button"
              role="tab"
              aria-selected={viewTab === 'settings'}
              onClick={() => setViewTab('settings')}
              className={`export-view-tab ${viewTab === 'settings' ? 'export-view-tab--active' : ''}`}
            >
              Параметры
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewTab === 'preview'}
              onClick={() => setViewTab('preview')}
              className={`export-view-tab ${viewTab === 'preview' ? 'export-view-tab--active' : ''}`}
            >
              Предпросмотр
            </button>
          </div>

          <button type="button" onClick={close} aria-label="Закрыть" title="Закрыть" className="icon-close-btn icon-close-btn--round">×</button>
        </div>

        {/* Responsive Layout: Settings Col + Preview Col */}
        <div className="export-layout" data-view={viewTab}>

          {/* Left Column: Settings */}
          <div className="export-settings-col">

            {/* Main format cards */}
            <div style={{ font: '500 var(--fs-label) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.14em', textTransform: 'uppercase', marginBottom: 12 }}>Формат</div>
            <div className="export-fmt-grid">
              {FORMAT_MAIN.map((o) => {
                const active = o.value === format;
                const isPro = PRO_FORMATS.includes(o.value);
                const showProBadge = !limits.canExportRich && isPro;
                return (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => setFormat(o.value)}
                    aria-pressed={active}
                    className="export-fmt-card"
                    style={{
                      padding: '12px 14px', borderRadius: 'var(--r-10)', textAlign: 'left', cursor: 'pointer',
                      border: active ? '1px solid var(--accent)' : '1px solid var(--border-soft)',
                      position: 'relative', overflow: 'hidden',
                      background: active ? 'var(--accent-soft)' : undefined,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        <span style={{ width: 14, height: 14, borderRadius: 'var(--r-full)', border: '1.5px solid ' + (active ? 'var(--accent)' : 'var(--border-strong)'), display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          {active && <span style={{ width: 6, height: 6, borderRadius: 'var(--r-full)', background: 'var(--accent)' }} />}
                        </span>
                        <span style={{ font: '500 var(--fs-md) var(--font-serif)', color: 'var(--ink)' }}>{o.label}</span>
                      </div>
                      {showProBadge && (
                        <span
                          className="chip chip--accent chip--sm"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 500, flexShrink: 0 }}
                          title="Формат доступен на тарифе Pro"
                        >
                          <Icon name="lock" size={10} />
                          <span>Pro</span>
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 'var(--fs-meta)', color: 'var(--ink-3)', lineHeight: 1.4 }}>{o.desc}</div>
                  </button>
                );
              })}
            </div>

            {/* Text formats strip */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 20, paddingBottom: 16, borderBottom: '1px solid var(--border-soft)' }}>
              {FORMAT_TEXT.map((o) => {
                const active = o.value === format;
                return (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => setFormat(o.value)}
                    aria-pressed={active}
                    className="export-fmt-btn"
                    style={{
                      padding: '4px 12px', borderRadius: 'var(--r-6)', fontSize: 'var(--fs-sm)', cursor: 'pointer',
                      border: active ? '1px solid var(--accent)' : '1px solid var(--border-soft)',
                      color: active ? 'var(--ink)' : 'var(--ink-3)',
                      font: '500 var(--fs-sm) var(--font-mono)',
                    }}
                  >
                    {o.label}
                  </button>
                );
              })}
              <span style={{ fontSize: 'var(--fs-meta)', color: 'var(--ink-4)', alignSelf: 'center', marginLeft: 4, whiteSpace: 'nowrap' }}>
                {FORMAT_TEXT.find(f => f.value === format)?.desc ?? 'текстовые форматы'}
              </span>
            </div>
            {FORMAT_TEXT.find(f => f.value === format)?.note && (
              <p role="note" style={{ margin: '-10px 0 20px', font: '400 var(--fs-meta)/1.5 var(--font-ui)', color: 'var(--ink-3)' }}>
                {FORMAT_TEXT.find(f => f.value === format)!.note}
              </p>
            )}

            {/* Metadata */}
            <div style={{ font: '500 var(--fs-label) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.14em', textTransform: 'uppercase', marginBottom: 12 }}>Метаданные</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 20 }}>
              <div style={{ padding: '10px 12px', background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-2)' }}>
                <div style={{ font: '400 var(--fs-label) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.1em', textTransform: 'uppercase', marginBottom: 3 }}>Название</div>
                <div style={{ fontSize: 'var(--fs-ui)', color: 'var(--ink)', overflowWrap: 'anywhere' }}>{book.title}</div>
              </div>
              <label className="export-field" style={{ display: 'block', cursor: 'text', padding: '10px 12px', background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-2)' }}>
                <div style={{ font: '400 var(--fs-label) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.1em', textTransform: 'uppercase', marginBottom: 3 }}>Автор</div>
                <input
                  aria-label="Автор"
                  value={authorName}
                  onChange={(e) => setAuthorName(e.target.value)}
                  placeholder="Имя автора…"
                  style={{ background: 'none', border: 'none', padding: 0, margin: 0, fontSize: 'var(--fs-ui)', color: 'var(--ink)', width: '100%', outline: 'none', fontFamily: 'inherit' }}
                />
              </label>
              <div style={{ padding: '10px 12px', background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-2)' }}>
                <div style={{ font: '400 var(--fs-label) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.1em', textTransform: 'uppercase', marginBottom: 3 }}>Жанр</div>
                <div style={{ fontSize: 'var(--fs-ui)', color: 'var(--ink)', overflowWrap: 'anywhere' }}>{(book.genres?.length ? book.genres.join(', ') : book.genre) || '—'}</div>
              </div>
              <div className="export-field" style={{ position: 'relative', padding: '10px 12px', background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-2)' }}>
                <div style={{ font: '400 var(--fs-label) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.1em', textTransform: 'uppercase', marginBottom: 3 }}>Язык</div>
                <button
                  ref={langBtnRef}
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={langOpen}
                  aria-label="Язык документа"
                  className="export-lang-btn"
                  onClick={() => {
                    if (langOpen) { setLangOpen(false); return; }
                    const r = langBtnRef.current!.getBoundingClientRect();
                    setLangPos({ top: r.bottom + 4, left: r.left, width: r.width });
                    setLangOpen(true);
                  }}
                  style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', width: '100%', textAlign: 'left', fontSize: 'var(--fs-ui)', color: 'var(--ink)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontFamily: 'inherit', outline: 'none' }}
                >
                  <span>{LANGUAGES.find(l => l.value === language)?.label}</span>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--ink-3)', flexShrink: 0 }}>
                    <polyline points="6 9 12 15 18 9"/>
                  </svg>
                </button>
              </div>
            </div>

            {/* Toggles */}
            <div style={{ font: '500 var(--fs-label) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.14em', textTransform: 'uppercase', marginBottom: 12 }}>Включить</div>
            {failedQueries.length > 0 && (
              <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8, fontSize: 'var(--fs-sm)', color: 'var(--ink-2)' }}>
                <span style={{ flex: 1 }}>Не загрузились: {failedNames}. Они на месте, но в этот файл не попадут.</span>
                <button type="button" className="btn" disabled={retrying} onClick={() => failedQueries.forEach((q) => void q.refetch())}>
                  {retrying ? 'Загружаем…' : 'Повторить'}
                </button>
              </div>
            )}
            <div ref={togglesRef} style={{ display: 'flex', flexDirection: 'column', gap: 2, marginBottom: 12 }}>
              <ToggleRow
                label={`Все главы (готовых: ${doneCnt} из ${chapters.length})`}
                hint={doneOnly ? `— только готовые (${doneCnt})` : undefined}
                isOn={!doneOnly}
                onChange={(v) => setDoneOnly(!v)}
              />
              <ToggleRow
                label="Титульная страница"
                isOn={includeTitlePage}
                onChange={setIncludeTitlePage}
              />
              <ToggleRow
                label="Заголовки глав внутри документа"
                isOn={includeChapterTitles}
                onChange={setIncludeChapterTitles}
              />
              <ToggleRow
                label="Примечания автора в конце глав"
                hint={notes.length
                  ? `— ${chapterNotesCount} к главам${bookNotesCount ? `, ${bookNotesCount} ${plural(bookNotesCount, 'общая', 'общие', 'общих')} — отдельным разделом` : ''}`
                  : emptyHint(notesQuery, '— нет заметок')}
                isOn={includeNotes && notes.length > 0}
                onChange={(v) => notes.length > 0 && setIncludeNotes(v)}
                isDisabled={notes.length === 0}
              />
              <ToggleRow
                label="Действующие лица в конце книги"
                hint={characterCount ? `— ${characterCount} ${plural(characterCount, 'персонаж', 'персонажа', 'персонажей')}` : '— нет персонажей'}
                isOn={includeCharacters && characterCount > 0}
                onChange={(v) => characterCount > 0 && setIncludeCharacters(v)}
                isDisabled={characterCount === 0}
              />
              <ToggleRow
                label="Локации в конце книги"
                hint={locationCount ? `— ${locationCount} ${plural(locationCount, 'локация', 'локации', 'локаций')}` : emptyHint(locationsQuery, '— нет локаций')}
                isOn={includeLocations && locationCount > 0}
                onChange={(v) => locationCount > 0 && setIncludeLocations(v)}
                isDisabled={locationCount === 0}
                isLast={format === 'pdf' && !showRoleToggle}
              />
              {showRoleToggle && (
                <ToggleRow
                  label="Роль локации в сюжете"
                  hint="— ваши пометки могут раскрыть сюжет"
                  isOn={includeLocationRole}
                  onChange={setIncludeLocationRole}
                  isLast={format === 'pdf'}
                />
              )}
              {format !== 'pdf' && (
                <ToggleRow
                  label="Карта мира отдельной страницей"
                  hint={!LAYOUT_FORMATS.includes(format) ? '— недоступно для текстовых форматов' : mapFailed ? '— не загрузилась' : !mapReady ? (mapQueries.some((q) => q.isPaused) ? '— нет сети' : '— загружаем…') : !hasMapContent ? '— карта не заполнена' : undefined}
                  isOn={includeMap && hasMapContent && LAYOUT_FORMATS.includes(format)}
                  onChange={(v) => hasMapContent && LAYOUT_FORMATS.includes(format) && setIncludeMap(v)}
                  isDisabled={!hasMapContent || !LAYOUT_FORMATS.includes(format)}
                  isLast
                />
              )}
            </div>

            {/* PDF page settings */}
            {format === 'pdf' && (
              <div style={{ paddingTop: 16, marginBottom: 4 }}>
                <div style={{ font: '500 var(--fs-label) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.14em', textTransform: 'uppercase', marginBottom: 10 }}>Страница</div>

                <div style={{ display: 'flex', gap: 7, marginBottom: 12 }}>
                  {(['a5', 'a4'] as PdfPageSize[]).map((size) => {
                    const active = pdfPageSize === size;
                    const labels: Record<PdfPageSize, { name: string; sub: string }> = {
                      a5: { name: 'A5 — Книга', sub: '148 × 210 мм · самиздат' },
                      a4: { name: 'A4 — Рукопись', sub: '210 × 297 мм · редактор' },
                    };
                    return (
                      <button
                        key={size}
                        type="button"
                        onClick={() => setPdfPageSize(size)}
                        aria-pressed={active}
                        style={{
                          flex: 1, padding: '10px 12px', borderRadius: 'var(--r-2)', cursor: 'pointer', textAlign: 'left',
                          border: active ? '1px solid var(--accent)' : '1px solid var(--border-soft)',
                          background: 'var(--surface)',
                        }}
                      >
                        <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 500, color: active ? 'var(--ink)' : 'var(--ink-2)', marginBottom: 2 }}>
                          {labels[size].name}
                        </div>
                        <div style={{ fontSize: 'var(--fs-label)', color: 'var(--ink-4)' }}>{labels[size].sub}</div>
                      </button>
                    );
                  })}
                </div>

                <div style={{
                  display: 'flex', gap: 8, alignItems: 'flex-start',
                  background: 'var(--surface)', border: '1px solid var(--border-soft)',
                  borderRadius: 'var(--r-2)', padding: '10px 14px',
                }}>
                  <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--accent)', flexShrink: 0, marginTop: 5 }} />
                  <span style={{ fontSize: 'var(--fs-meta)', color: 'var(--ink-3)', lineHeight: 1.6 }}>
                    PDF откроется в диалоге браузера. Выбери «Сохранить как PDF». Для наилучшего результата используй Chrome или Edge.
                  </span>
                </div>
              </div>
            )}

            {/* Paragraph style — rich formats only */}
            {LAYOUT_FORMATS.includes(format) && (
              <div style={{ paddingTop: 16, marginBottom: 4 }}>
                <div style={{ font: '500 var(--fs-label) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.14em', textTransform: 'uppercase', marginBottom: 10 }}>Абзацы</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {([
                    { value: 'indent' as ParagraphStyle, label: 'Книжный', hint: 'красная строка, без интервала' },
                    { value: 'spacing' as ParagraphStyle, label: 'Цифровой', hint: 'интервал между абзацами' },
                    { value: 'both' as ParagraphStyle, label: 'Смешанный', hint: 'красная строка + интервал' },
                  ]).map((s) => {
                    const active = paragraphStyle === s.value;
                    return (
                      <button
                        key={s.value}
                        type="button"
                        onClick={() => { setParagraphStyle(s.value); localStorage.setItem('export-paragraph-style', s.value); }}
                        aria-pressed={active}
                        className="export-fmt-card"
                        style={{
                          padding: '6px 14px', borderRadius: 'var(--r-2)', cursor: 'pointer', textAlign: 'left',
                          border: active ? '1px solid var(--accent)' : '1px solid var(--border-soft)',
                        }}
                      >
                        <div style={{ font: '500 var(--fs-sm) var(--font-ui)', color: active ? 'var(--ink)' : 'var(--ink-2)' }}>{s.label}</div>
                        <div style={{ fontSize: 'var(--fs-label)', color: 'var(--ink-3)', marginTop: 1 }}>{s.hint}</div>
                      </button>
                    );
                  })}
                </div>
                {format === 'fb2' && (
                  <div style={{ fontSize: 'var(--fs-meta)', color: 'var(--ink-4)', marginTop: 8 }}>
                    Для FB2 стиль абзацев задаётся настройками читалки, не документом
                  </div>
                )}
              </div>
            )}

            {isBookOwner(book, user?.id) && <BookArchiveCard book={book} />}
          </div>

          {/* Right Column: Interactive Book Preview */}
          <div className="export-preview-col">
            <BookExportPreview
              book={book}
              authorName={authorName}
              format={format}
              paragraphStyle={paragraphStyle}
              pdfPageSize={pdfPageSize}
              selectedChapters={selectedChapters}
              includeTitlePage={includeTitlePage}
              includeChapterTitles={includeChapterTitles}
              includeCharacters={includeCharacters}
              includeLocations={includeLocations}
              includeLocationRole={includeLocationRole}
              includeMap={includeMap}
              characters={characters}
              locations={mapLocations}
              hasMapContent={hasMapContent}
              series={series}
            />
          </div>

        </div>

        {/* Вне прокрутки, у кнопки: в конце параметров сбой скачивания был не виден. */}
        {error && <ErrorBanner message={error} onDismiss={clearError} size="sm" style={{ margin: '12px 16px', flexShrink: 0 }} />}

        {/* Footer */}
        <div className="export-footer" style={{ padding: '16px 28px', borderTop: '1px solid var(--border-soft)', display: 'flex', alignItems: 'center', gap: 12, background: 'var(--surface)' }}>
          <div className="export-footer-info" style={{ minWidth: 0, overflow: 'hidden' }}>
            <div style={{ font: '500 var(--fs-sm) var(--font-mono)', color: 'var(--ink-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{filename}</div>
            <div style={{ fontSize: 'var(--fs-meta)', color: 'var(--ink-4)', marginTop: 1 }}>
              {format === 'pdf'
                ? `~${selectedChapters.length ? Math.max(1, Math.round(totalWords / 250)) : 0} стр. · ${pdfPageSize.toUpperCase()}`
                : estimateSize(format, selectedChapters)}
            </div>
          </div>
          <span className="export-footer-spacer" style={{ flex: 1 }} />
          <div className="export-footer-actions" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Link to={`/books/${bookId}`} className="btn btn--ghost" style={{ textDecoration: 'none' }}>Отмена</Link>
            <button
              onClick={onDownload}
              disabled={busy || selectedChapters.length === 0}
              className="btn btn--primary"
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              {busy && <span className="btn-spinner" />}
              {!busy && isProLocked && <Icon name="lock" size={14} />}
              {!busy && !isProLocked && <Icon name="download" size={14} />}
              {downloadLabel}
            </button>
          </div>
        </div>
      </div>

      <UpgradePrompt open={showUpgrade} feature="export" onClose={() => setShowUpgrade(false)} />
      {langOpen && <div onClick={() => { setLangOpen(false); langBtnRef.current?.focus(); }} style={{ position: 'fixed', inset: 0, zIndex: 'calc(var(--z-dropdown) - 1)' }} />}
      {langOpen && (
        <div role="menu" aria-label="Язык документа" ref={focusMenu} onKeyDown={(e) => onMenuKeyDown(e, closeLang, langBtnRef.current)} style={{ position: 'fixed', top: langPos.top, left: langPos.left, width: langPos.width, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 'var(--r-2)', zIndex: 'var(--z-dropdown)', boxShadow: 'var(--shadow-pop)', overflow: 'hidden' }}>
          {LANGUAGES.map(l => (
            <button
              key={l.value}
              type="button"
              role="menuitemradio"
              aria-checked={language === l.value}
              onClick={() => { setLanguage(l.value); setLangOpen(false); langBtnRef.current?.focus(); }}
              className="listbox-option"
              style={{ fontSize: 'var(--fs-ui)' }}
            >
              {l.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
