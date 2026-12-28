import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { CALCULATOR_EXAMPLE } from '../data/calculatorExample';
import { trackGoal } from '../lib/analytics';
import type { DocxBook, DocxChapter, EbookFormat } from '../lib/docxConverter';
import type { CoverData } from '../lib/export';
import { plural } from '../lib/i18n';
import type { SplitMode } from '../lib/importSplit';
import { loadReader, useManuscriptFile } from '../lib/useManuscriptFile';
import { Icon } from './Icon';
import '../styles/author-sheet.css';
import '../styles/docx-converter.css';

const VISIBLE_CHAPTERS = 40;

const EXAMPLE = {
  title: CALCULATOR_EXAMPLE.title,
  author: 'Анна Корвин',
  chapters: CALCULATOR_EXAMPLE.chapters.map((c) => ({ title: c.title, html: '', preview: c.html, chars: c.chars })),
};

const MODE_LABELS: Record<SplitMode, string> = {
  headings: 'По заголовкам Word',
  pattern: 'По строкам «Глава 1»',
  single: 'Не делить на главы',
};

const PAGES = { cover: 'Обложка', title: 'Титул', toc: 'Оглавление', chapter: 'Глава' } as const;
type PageId = keyof typeof PAGES;

const loadConverter = () => loadReader(import('../lib/docxConverter'));
const DOCX = {
  accept: '.docx,.doc',
  read: async (file: File): Promise<DocxBook & { needsPro?: false }> => (await loadConverter()).readDocxBook(file),
};

const num = (n: number) => n.toLocaleString('ru');
const reason = (e: unknown, fallback: string) => (e instanceof Error && /[а-яё]/i.test(e.message) ? e.message : fallback);

/** Конвертер в виде окна студии: рукопись видно по главам до скачивания. Описание: docs/features/docx-converter.md. */
export function DocxConverter() {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [mode, setMode] = useState<SplitMode>('headings');
  const [chapters, setChapters] = useState<DocxChapter[]>(EXAMPLE.chapters);
  const [cover, setCover] = useState<{ data: CoverData; url: string } | null>(null);
  const [page, setPage] = useState<PageId>('chapter');
  const [current, setCurrent] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [allChapters, setAllChapters] = useState(false);
  const [building, setBuilding] = useState<EbookFormat | null>(null);
  const [saved, setSaved] = useState<{ name: string; lostImages: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** Второе нажатие приходит раньше, чем кнопка успевает погаснуть. */
  const busy = useRef(false);
  const desk = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const coverInput = useRef<HTMLInputElement>(null);

  const manuscript = useManuscriptFile(
    DOCX,
    (next) => {
      setTitle(next.title);
      setAuthor(next.author);
      setMode(next.mode);
      setCover(null);
      setSaved(null);
      setProblem(null);
      setAllChapters(false);
      showChapters(next.chapters);
      trackGoal('conv_file_open');
    },
    () => trackGoal('conv_studio_click'),
  );
  const { reading, saving, notice } = manuscript;
  const book = manuscript.opened?.book;
  const error = manuscript.error ?? problem;

  /** Файл, для которого выбирали обложку или собирали книгу, могли сменить, пока шла работа. */
  const latest = useRef(book);
  latest.current = book;

  useEffect(() => () => book?.release(), [book]);
  useEffect(() => () => { if (cover) URL.revokeObjectURL(cover.url); }, [cover]);

  const shownTitle = (book ? title.trim() : EXAMPLE.title) || 'Без названия';
  const shownAuthor = (book ? author.trim() : EXAMPLE.author) || 'Автор не указан';
  const chapter = chapters[current];
  const listed = allChapters ? chapters : chapters.slice(0, VISIBLE_CHAPTERS);
  const pages: PageId[] = cover ? ['cover', 'title', 'toc', 'chapter'] : ['title', 'toc', 'chapter'];

  function show(next: PageId, index = current) {
    setPage(next);
    setCurrent(index);
    setExpanded(false);
    if (sheet.current) sheet.current.scrollTop = 0;
  }
  function showChapters(next: DocxChapter[]) {
    setChapters(next);
    show('chapter', 0);
  }
  /** На телефоне список глав стоит под страницей книги, а оглавление бывает длиной в несколько экранов: без прокрутки начала главы не видно. */
  function openChapter(index: number) {
    show('chapter', index);
    if (window.matchMedia?.('(max-width: 767px)').matches) desk.current?.scrollIntoView({ block: 'start' });
  }

  async function pickCover(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProblem(null);
    try {
      const data = await (await loadConverter()).readCover(file);
      if (latest.current !== book) return;
      setCover({ data, url: URL.createObjectURL(new Blob([data.data], { type: data.mime })) });
      show('cover');
    } catch (err) {
      if (latest.current === book) setProblem(reason(err, 'Не удалось прочитать картинку. Подойдёт обложка в JPEG, PNG или WebP.'));
    }
  }

  async function download(format: EbookFormat) {
    if (!book || busy.current) return;
    busy.current = true;
    setBuilding(format);
    setProblem(null);
    try {
      const [file, { triggerDownload }] = await Promise.all([
        book.build(format, { title, author, chapters, cover: cover?.data }),
        import('../lib/download'),
      ]);
      if (latest.current !== book) return;
      triggerDownload(file.blob, file.name);
      setSaved({ name: file.name, lostImages: file.lostImages });
      trackGoal(`conv_${format}`);
    } catch {
      if (latest.current === book) setProblem(`Не удалось собрать ${format.toUpperCase()}. Попробуйте ещё раз. Если не поможет, уберите из файла Word большие картинки.`);
    } finally {
      busy.current = false;
      setBuilding(null);
    }
  }

  const downloadButton = (format: EbookFormat, primary: boolean) => (
    <button
      type="button"
      className={primary ? 'btn btn--primary' : 'btn'}
      onClick={() => void download(format)}
      disabled={reading || building !== null}
      aria-busy={building === format}
    >
      {building === format ? <span className="btn-spinner" aria-hidden="true" /> : <Icon name="download" />}
      {building === format ? 'Собираем…' : `Скачать ${format.toUpperCase()}`}
    </button>
  );

  return (
    <div className="conv">
      <section
        className={manuscript.dragOver ? 'asheet asheet--over' : 'asheet'}
        aria-label="Конвертер"
        aria-busy={reading}
        {...manuscript.dropProps}
      >
        <div className="asheet__bar">
          {book ? (
            <>
              <div className="asheet__field conv__grow ym-hide-content ym-disable-keys">
                <label className="label" htmlFor="conv-title">Название книги</label>
                <input id="conv-title" className="input" maxLength={120} autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <div className="asheet__field conv__grow ym-hide-content ym-disable-keys">
                <label className="label" htmlFor="conv-author">Автор</label>
                <input id="conv-author" className="input" maxLength={120} autoComplete="off" placeholder="Имя или псевдоним" value={author} onChange={(e) => setAuthor(e.target.value)} />
              </div>
              <div className="asheet__actions">
                {downloadButton('epub', false)}
                {downloadButton('fb2', true)}
              </div>
            </>
          ) : (
            <>
              <p className="conv__ask">Выберите рукопись в формате .docx<span className="asheet__drag"> или перетащите её в окно</span></p>
              <div className="asheet__actions">
                <button type="button" className="btn btn--primary" onClick={manuscript.pick} disabled={reading}>
                  {reading && <span className="btn-spinner" aria-hidden="true" />}
                  {reading ? 'Читаем файл…' : 'Выбрать файл Word'}
                </button>
              </div>
            </>
          )}
          <input {...manuscript.inputProps} />
          <input ref={coverInput} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label="Обложка" onChange={(e) => void pickCover(e)} />
        </div>

        {error && <p className="asheet__error" role="alert">{error}</p>}
        {/* Область объявления стоит всегда: появившуюся вместе с текстом диктор пропускает. */}
        <div role="status">
          {saved && (
            <div className="asheet__notice">
              <p className="ym-hide-content">
                <b>{saved.name} скачан.</b>{' '}
                {saved.lostImages > 0 && `Картинок не прочитано: ${saved.lostImages}, в файл они не вошли. `}
                Захотите поправить текст, откройте рукопись в студии: первая книга бесплатна.
                Перейдёт сам файл Word, а название, обложку и деление на главы вы выберете там заново.
              </p>
              <button type="button" className="btn" onClick={manuscript.save} disabled={saving}>Открыть в студии</button>
            </div>
          )}
        </div>
        {notice && (
          <div className="asheet__notice" role="alert">
            <p>{notice}</p>
            <button type="button" className="btn" onClick={manuscript.proceed}>Продолжить</button>
          </div>
        )}

        <div className="conv__body ym-hide-content">
          <aside className="sb" aria-label="Главы книги">
            <div className="sb-head">
              <span className="sb-book-title">{shownTitle}</span>
              <span className="sb-book-author">{shownAuthor} · {chapters.length} {plural(chapters.length, 'глава', 'главы', 'глав')}</span>
            </div>
            <div className="sb-body">
              <div className="sb-section"><span className="sb-section-title">Главы</span></div>
              {book && book.modes.length > 1 && (
                <div className="conv__mode">
                  <select
                    className="input"
                    aria-label="Как делить на главы"
                    value={mode}
                    onChange={(e) => {
                      const next = e.target.value as SplitMode;
                      setMode(next);
                      showChapters(book.split(next));
                    }}
                  >
                    {book.modes.map((m) => <option key={m} value={m}>{MODE_LABELS[m]}</option>)}
                  </select>
                </div>
              )}
              <div className="sb-list">
                {listed.map((c, i) => {
                  const on = page === 'chapter' && i === current;
                  return (
                    <button key={i} type="button" className={on ? 'sb-item sb-item--on' : 'sb-item'} aria-current={on || undefined} onClick={() => openChapter(i)}>
                      <span className="sb-item-num">{i + 1}</span>
                      <span className="sb-item-title">{c.title}</span>
                    </button>
                  );
                })}
                {listed.length < chapters.length && (
                  <button type="button" className="sb-item sb-item--add" onClick={() => setAllChapters(true)}>
                    <span />
                    <span className="sb-item-title">Все главы: {chapters.length}</span>
                  </button>
                )}
              </div>
            </div>
          </aside>

          <div className="conv__desk" ref={desk}>
            <div className="tb">
              <div className="conv__pages" role="group" aria-label="Что показать">
                {pages.map((id) => (
                  <button key={id} type="button" className={id === page ? 'tb-btn tb-btn--on' : 'tb-btn'} aria-pressed={id === page} onClick={() => show(id)}>
                    {PAGES[id]}
                  </button>
                ))}
              </div>
              {page === 'chapter' && (
                <div className="conv__step">
                  <button type="button" className="tb-btn conv__back" aria-label="Предыдущая глава" disabled={current === 0} onClick={() => show('chapter', current - 1)}><Icon name="chev" /></button>
                  <span>{current + 1} из {chapters.length}</span>
                  <button type="button" className="tb-btn" aria-label="Следующая глава" disabled={current === chapters.length - 1} onClick={() => show('chapter', current + 1)}><Icon name="chev" /></button>
                </div>
              )}
            </div>
            {/* На телефоне сворачивается только глава: у неё есть кнопка «Раскрыть главу». */}
            <div className={expanded || page !== 'chapter' ? 'sheet-wrap sheet-wrap--open' : 'sheet-wrap'} ref={sheet} tabIndex={0} role="region" aria-label="Страница книги">
              <article className={`sheet conv__sheet conv__sheet--${page}`}>
                {page === 'cover' && cover && <img src={cover.url} alt="Обложка книги" />}
                {page === 'title' && (
                  <>
                    <p className="conv__title">{shownTitle}</p>
                    <p className="conv__author">{shownAuthor}</p>
                  </>
                )}
                {page === 'toc' && (
                  <>
                    <h2 className="book-preview-section-heading">Оглавление</h2>
                    <div className="book-preview-toc-list">
                      {chapters.map((c, i) => (
                        <button key={i} type="button" className="book-preview-toc-row" onClick={() => openChapter(i)}>
                          <span className="book-preview-toc-num">{i + 1}.</span>
                          <span className="book-preview-toc-name">{c.title}</span>
                          <span className="book-preview-toc-dots" />
                          <span className="book-preview-toc-meta">{num(c.chars)}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {page === 'chapter' && (
                  <>
                    <h2 className="ch-title">{chapter.title}</h2>
                    {/* Файл очищен в docxConverter, пример — наш собственный текст. */}
                    {chapter.preview
                      ? <div dangerouslySetInnerHTML={{ __html: chapter.preview }} />
                      : <p className="no-indent">В этой главе нет текста.</p>}
                  </>
                )}
              </article>
            </div>
            {page === 'chapter' && !expanded && (
              <button type="button" className="asheet__unfold" onClick={() => setExpanded(true)}>Раскрыть главу</button>
            )}
          </div>

          <aside className="rp conv__side" aria-label="О файле">
            {book ? (
              <>
                <div>
                  <p className="sb-section-title">Обложка</p>
                  <button type="button" className={cover ? 'conv__cover conv__cover--set' : 'conv__cover'} onClick={() => coverInput.current?.click()}>
                    {cover ? <img src={cover.url} alt="" /> : <Icon name="image" size={20} />}
                    <span>{cover ? 'Заменить обложку' : 'Добавить обложку'}</span>
                  </button>
                </div>
                {book.notices.length > 0 && (
                  <div className="conv__notices">
                    <p className="sb-section-title">Что изменится</p>
                    {book.notices.map((n) => <p key={n}>{n}</p>)}
                  </div>
                )}
              </>
            ) : (
              <>
                <p className="sb-section-title">Пример</p>
                <p>Так выглядит готовая книга: титул, оглавление и главы по порядку.</p>
                <p>Откройте свою рукопись, проверьте главы, впишите название и автора, добавьте обложку.</p>
              </>
            )}
          </aside>
        </div>

        <div className="status">
          <i className="status-dot" aria-hidden="true" />
          <span>{book ? 'Файл прочитан на вашем устройстве' : 'Пример'}</span>
          <span aria-hidden="true">·</span>
          <span>Глав: {chapters.length}</span>
          <span aria-hidden="true">·</span>
          <span>Знаков: {num(chapters.reduce((sum, c) => sum + c.chars, 0))}</span>
          {book && (
            <button type="button" className="conv__other" onClick={manuscript.pick} disabled={reading}>
              {reading ? 'Читаем файл…' : 'Другой файл'}
            </button>
          )}
        </div>
      </section>
      <p className="asheet__foot">
        {saved
          ? 'Входите в этом же браузере: файл для студии хранится только в нём и не дольше суток.'
          : 'DOCX до 20 МБ. Файл читает ваш браузер, на сервер он не уходит. Регистрация не нужна.'}
      </p>
    </div>
  );
}
