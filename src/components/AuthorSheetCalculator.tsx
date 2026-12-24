import { useRef, useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CALCULATOR_EXAMPLE, EXAMPLE_CAST, EXAMPLE_HISTORY, EXAMPLE_START_CHAPTER,
} from '../data/calculatorExample';
import { trackGoal } from '../lib/analytics';
import { a4Pages, approxWords, formatSheets, parseChars, sheetUnit } from '../lib/authorSheets';
import type { MeasuredManuscript } from '../lib/manuscriptVolume';
import { savePendingManuscript } from '../lib/pendingManuscript';
import '../styles/author-sheet.css';

const ACCEPT = '.docx,.doc,.txt,.md,.markdown,.fb2,.epub';
const SIGNUP = '/login?tab=signup';
const VISIBLE_CHAPTERS = 10;

const num = (n: number) => n.toLocaleString('ru');

/**
 * Калькулятор в виде окна студии. Ответ сверху относится к числу в поле, рукопись под ним — к примеру
 * или к открытому файлу: ввод числа её не убирает, иначе студия пропадала бы в момент ответа.
 */
export function AuthorSheetCalculator() {
  const navigate = useNavigate();
  const [book, setBook] = useState<MeasuredManuscript>(CALCULATOR_EXAMPLE);
  const [file, setFile] = useState<File | null>(null);
  const [current, setCurrent] = useState(EXAMPLE_START_CHAPTER);
  const [allChapters, setAllChapters] = useState(false);
  const [expanded, setExpanded] = useState(false);
  /** Набранное как есть; null — в поле объём показанной рукописи. */
  const [typed, setTyped] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<'pro' | 'storage' | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const paper = useRef<HTMLElement>(null);
  const run = useRef(0);
  const counted = useRef(false);

  const chars = typed === null ? book.chars : parseChars(typed);
  const fieldValue = typed === null ? num(book.chars) : editing || !chars ? typed : num(chars);
  const chapter = book.chapters[current];
  const longest = Math.max(...book.chapters.map((c) => c.chars), 1);
  const listed = allChapters ? book.chapters : book.chapters.slice(0, VISIBLE_CHAPTERS);
  const history = EXAMPLE_HISTORY.filter((h) => h.chapter <= current + 1);
  const pages = a4Pages(chars);

  const showChapter = (index: number) => {
    setCurrent(index);
    setExpanded(false);
    if (paper.current) paper.current.scrollTop = 0;
  };

  const openFile = async (next: File) => {
    const id = ++run.current;
    setReading(true);
    setError(null);
    setNotice(null);
    try {
      const { measureManuscript } = await import('../lib/manuscriptVolume').catch(() => {
        throw new Error('Не удалось загрузить чтение файлов. Проверьте связь и выберите файл ещё раз.');
      });
      const measured = await measureManuscript(next);
      if (id !== run.current) return;
      setBook(measured);
      setFile(next);
      setTyped(null);
      setAllChapters(false);
      showChapter(0);
      trackGoal('calc_file_open');
    } catch (e) {
      if (id === run.current) setError(e instanceof Error ? e.message : 'Не удалось прочитать файл.');
    } finally {
      if (id === run.current) setReading(false);
    }
  };

  const save = async (proAccepted = false) => {
    if (!file || saving) return;
    if (!proAccepted) trackGoal('calc_save_click');
    if (book.needsPro && !proAccepted) {
      setNotice('pro');
      return;
    }
    setSaving(true);
    const saved = await savePendingManuscript(file);
    setSaving(false);
    if (saved) navigate(SIGNUP);
    else setNotice('storage');
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const dropped = e.dataTransfer.files[0];
    if (dropped) void openFile(dropped);
  };

  return (
    <div>
      <section
        className={dragOver ? 'asheet asheet--over' : 'asheet'}
        aria-label="Калькулятор"
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false); }}
        onDrop={onDrop}
      >
        <div className="asheet__bar">
          <div className="asheet__field">
            <label htmlFor="asheet-chars">Знаков с пробелами</label>
            <input
              id="asheet-chars"
              className="input"
              inputMode="numeric"
              autoComplete="off"
              value={fieldValue}
              onFocus={(e) => { setEditing(true); if (typed === null) e.target.select(); }}
              // Щелчок снимает выделение, сделанное при фокусе.
              onClick={(e) => { if (typed === null) e.currentTarget.select(); }}
              onBlur={() => setEditing(false)}
              onChange={(e) => {
                setTyped(e.target.value);
                if (!counted.current) { counted.current = true; trackGoal('calc_count'); }
              }}
            />
          </div>
          <div className="asheet__answer" role="status">
            <p className="asheet__sheets"><span className="asheet__big">{formatSheets(chars)}</span> {sheetUnit(chars)}</p>
            {pages > 0 && <p className="asheet__pages"><b>{num(pages)}</b> стр. А4</p>}
          </div>
          <div className="asheet__actions">
            {file && (
              <button type="button" className="btn btn--primary" onClick={() => void save()} disabled={saving || reading}>
                Сохранить как книгу
              </button>
            )}
            <button
              type="button"
              className={file ? 'btn' : 'btn btn--primary'}
              onClick={() => fileInput.current?.click()}
              aria-busy={reading}
            >
              {reading && <span className="btn-spinner" aria-hidden="true" />}
              {reading ? 'Читаем файл…' : file ? 'Другой файл' : 'Открыть рукопись'}
            </button>
            <input
              ref={fileInput}
              type="file"
              accept={ACCEPT}
              hidden
              aria-label="Файл рукописи"
              onChange={(e) => {
                const picked = e.target.files?.[0];
                e.target.value = '';
                if (picked) void openFile(picked);
              }}
            />
          </div>
        </div>

        {error && <p className="asheet__error" role="alert">{error}</p>}
        {notice && (
          <div className="asheet__notice" role="alert">
            <p>
              {notice === 'pro'
                ? 'Перенос FB2 и EPUB в книгу входит в Pro. Бесплатно переносится та же рукопись в DOCX, TXT или Markdown.'
                : 'Браузер не дал сохранить файл. Зарегистрироваться можно, но после входа придётся выбрать файл ещё раз. Возможно, открыто приватное окно или на устройстве нет места.'}
            </p>
            <button type="button" className="btn" onClick={() => { if (notice === 'pro') void save(true); else navigate(SIGNUP); }}>
              Продолжить
            </button>
          </div>
        )}

        <div className="asheet__body ym-hide-content">
          <div className="asheet__side">
            <p className="asheet__book">{book.title}</p>
            <p className="asheet__muted">{file ? 'Ваша рукопись' : 'Пример рукописи'}</p>
            <p className="asheet__caption"><span>Главы</span><span>авт. л.</span></p>
            {listed.map((c, i) => (
              <button
                key={i}
                type="button"
                className="asheet__chapter"
                aria-current={i === current || undefined}
                onClick={() => showChapter(i)}
              >
                <span className="asheet__title" title={c.title}>{c.title}</span>
                <span className="asheet__volume">{formatSheets(c.chars)}</span>
                <span className="asheet__track" aria-hidden="true">
                  <span style={{ width: `${Math.max(2, (c.chars / longest) * 100)}%` }} />
                </span>
              </button>
            ))}
            {listed.length < book.chapters.length && (
              <button type="button" className="asheet__more" onClick={() => setAllChapters(true)}>
                Все главы: {book.chapters.length}
              </button>
            )}
          </div>

          <div className="asheet__desk">
            <article
              ref={paper}
              className={expanded ? 'asheet__paper asheet__paper--open' : 'asheet__paper'}
              tabIndex={0}
              aria-label={`Текст главы «${chapter.title}»`}
            >
              <h2>{chapter.title}</h2>
              {/* Файл очищен в manuscriptVolume, пример — наш собственный текст. */}
              <div dangerouslySetInnerHTML={{ __html: chapter.html }} />
            </article>
            {!expanded && (
              <button type="button" className="asheet__unfold" onClick={() => setExpanded(true)}>Раскрыть главу</button>
            )}
          </div>

          <div className="asheet__cast">
            <p className="asheet__muted">В этой главе</p>
            {file ? (
              <p className="asheet__hint">
                Здесь будут герои вашей книги. Заведите карточку, и студия найдёт имя в тексте
                и покажет, кто кому кем приходится к этой главе.
              </p>
            ) : (
              <>
                {EXAMPLE_CAST[current].map((hero) => (
                  <div key={hero.name} className="asheet__hero">
                    <span className="asheet__avatar" aria-hidden="true">{hero.initials}</span>
                    <span><b>{hero.name}</b><small>{hero.about}</small></span>
                  </div>
                ))}
                {history.length > 0 && (
                  <>
                    <p className="asheet__muted asheet__muted--rule">Кто Лето для Иней</p>
                    <ol className="asheet__history">
                      {history.map((h, i) => (
                        <li key={h.chapter} aria-current={i === history.length - 1 || undefined}>
                          <small>Глава <span>{h.chapter}</span></small>{h.label}
                        </li>
                      ))}
                    </ol>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        <div className="asheet__status">
          <span>
            <i className="status-dot" aria-hidden="true" />
            {typed !== null ? 'Посчитано по числу знаков' : file ? 'Файл прочитан на вашем устройстве' : 'Пример'}
          </span>
          <span>Знаков: {num(chars)}</span>
          <span>Слов: {typed !== null ? `≈ ${num(approxWords(chars))}` : num(book.words)}</span>
        </div>
      </section>
      <p className="asheet__foot">
        {file
          ? 'После входа рукопись откроется в студии по главам. Входите в этом же браузере: файл хранится только в нём и не дольше суток.'
          : <>DOCX, TXT, Markdown, FB2 и EPUB до 20 МБ<span className="asheet__drag">, можно перетащить в окно</span>. Файл читает ваш браузер, на сервер он не уходит.</>}
      </p>
    </div>
  );
}
