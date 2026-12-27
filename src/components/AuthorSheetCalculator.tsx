import { useRef, useState } from 'react';
import {
  CALCULATOR_EXAMPLE, EXAMPLE_CAST, EXAMPLE_HISTORY, EXAMPLE_START_CHAPTER,
} from '../data/calculatorExample';
import { trackGoal } from '../lib/analytics';
import { a4Pages, approxWords, formatSheets, parseChars, sheetUnit } from '../lib/authorSheets';
import { ANY_MANUSCRIPT, useManuscriptFile } from '../lib/useManuscriptFile';
import '../styles/author-sheet.css';

const VISIBLE_CHAPTERS = 10;

const num = (n: number) => n.toLocaleString('ru');

/**
 * Калькулятор в виде окна студии. Ответ сверху относится к числу в поле, рукопись под ним — к примеру
 * или к открытому файлу: ввод числа её не убирает, иначе студия пропадала бы в момент ответа.
 */
export function AuthorSheetCalculator() {
  const [current, setCurrent] = useState(EXAMPLE_START_CHAPTER);
  const [allChapters, setAllChapters] = useState(false);
  const [expanded, setExpanded] = useState(false);
  /** Набранное как есть; null — в поле объём показанной рукописи. */
  const [typed, setTyped] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const paper = useRef<HTMLElement>(null);
  const counted = useRef(false);

  const manuscript = useManuscriptFile(
    ANY_MANUSCRIPT,
    () => {
      setTyped(null);
      setAllChapters(false);
      showChapter(0);
      trackGoal('calc_file_open');
    },
    () => trackGoal('calc_save_click'),
  );
  const { reading, saving, error, notice } = manuscript;
  const file = manuscript.opened?.file;
  const book = manuscript.opened?.book ?? CALCULATOR_EXAMPLE;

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

  return (
    <div>
      <section
        className={manuscript.dragOver ? 'asheet asheet--over' : 'asheet'}
        aria-label="Калькулятор"
        {...manuscript.dropProps}
      >
        <div className="asheet__bar">
          <div className="asheet__field">
            <label className="label" htmlFor="asheet-chars">Знаков с пробелами</label>
            <input
              id="asheet-chars"
              className="input"
              inputMode="numeric"
              autoComplete="off"
              value={fieldValue}
              onFocus={(e) => { setEditing(true); if (typed === null) e.target.select(); }}
              // Щелчок снимает выделение, сделанное при фокусе.
              onClick={(e) => { if (typed === null) e.currentTarget.select(); }}
              // Пустое поле возвращает объём рукописи: иначе файл пришлось бы открывать заново.
              onBlur={() => { setEditing(false); if (!typed?.trim()) setTyped(null); }}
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
              <button type="button" className="btn btn--primary" onClick={manuscript.save} disabled={saving || reading}>
                Сохранить как книгу
              </button>
            )}
            <button
              type="button"
              className={file ? 'btn' : 'btn btn--primary'}
              onClick={manuscript.pick}
              aria-busy={reading}
            >
              {reading && <span className="btn-spinner" aria-hidden="true" />}
              {reading ? 'Читаем файл…' : file ? 'Другой файл' : 'Открыть рукопись'}
            </button>
            <input {...manuscript.inputProps} />
          </div>
          <p className="asheet__muted asheet__rule-note">
            Стихи считают по строкам: 700 строк = 1 авторский лист.
            {book.hasNotes && typed === null && ' Сноски посчитаны: Word учитывает их по отдельной галочке.'}
          </p>
        </div>

        {error && <p className="asheet__error" role="alert">{error}</p>}
        {notice && (
          <div className="asheet__notice" role="alert">
            <p>{notice}</p>
            <button type="button" className="btn" onClick={manuscript.proceed}>
              Продолжить
            </button>
          </div>
        )}

        <div className="asheet__body ym-hide-content">
          <div className="asheet__side">
            <p className="sb-book-title asheet__book">{book.title}</p>
            <p className="asheet__muted">{file ? 'Ваша рукопись' : 'Пример рукописи'}</p>
            <p className="sb-section-title asheet__caption"><span>Главы</span><span>авт. л.</span></p>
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
            <p className="sb-section-title">В этой главе</p>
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
                    <p className="sb-section-title asheet__rule">Кто Лето для Иней</p>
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
