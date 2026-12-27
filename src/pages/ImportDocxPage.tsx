// Поисковая страница «Импорт рукописи из Word (DOCX)» (G-22).
import { useCallback, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { LogoMark } from '../components/LogoMark';
import { trackGoal } from '../lib/analytics';
import { formatSheets, sheetUnit } from '../lib/authorSheets';
import { plural } from '../lib/i18n';
import { breadcrumbJsonLd, useJsonLd } from '../lib/useJsonLd';
import { ANY_MANUSCRIPT, useManuscriptFile } from '../lib/useManuscriptFile';
import { usePageMeta } from '../lib/usePageMeta';
import '../styles/import-docx.css';

const VISIBLE_CHAPTERS = 10;

const chars = (n: number) => `${n.toLocaleString('ru')} ${plural(n, 'знак', 'знака', 'знаков')}`;

export default function ImportDocxPage() {
  usePageMeta({
    title: 'Импорт рукописи из Word (DOCX) в главы книги — Авторская студия',
    description: 'Как перенести роман из Word в Авторскую студию: заголовки DOCX автоматически становятся оглавлением, иллюстрации и сноски сохраняются. Честно про таблицы и режим правок.',
    path: '/import-docx',
    preview: {
      title: 'Импорт рукописи из Word в главы книги',
      description: 'Заголовки Word становятся оглавлением, картинки и сноски переносятся в главы. Бесплатно для DOCX, TXT и Markdown.',
    },
  });
  useJsonLd('breadcrumb', breadcrumbJsonLd('Импорт из Word', '/import-docx'));
  const [allChapters, setAllChapters] = useState(false);
  const manuscript = useManuscriptFile(
    ANY_MANUSCRIPT,
    () => { setAllChapters(false); trackGoal('import_file_open'); },
    () => trackGoal('import_save_click'),
  );
  const { opened, reading, saving, error, notice } = manuscript;
  const book = opened?.book;
  const listed = book && (allChapters ? book.chapters : book.chapters.slice(0, VISIBLE_CHAPTERS));
  const picker = useRef<HTMLElement>(null);
  const primary = useRef<HTMLButtonElement>(null);

  // На телефоне сообщение встаёт ниже края экрана или под баннер куки: без прокрутки кнопка будто не сработала.
  const revealMessage = useCallback((message: HTMLElement | null) => {
    if (message && window.matchMedia?.('(max-width: 700px)').matches) picker.current?.scrollIntoView({ block: 'start' });
  }, []);

  // Нижняя кнопка: к выбору файла, а когда он уже выбран — к сохранению.
  const toPicker = () => {
    picker.current?.scrollIntoView({ block: 'start' });
    primary.current?.focus({ preventScroll: true });
    if (!opened) manuscript.pick();
  };

  return (
    <div className="as doc-page" style={{ minHeight: '100dvh', background: 'var(--bg)', padding: '56px 24px 80px' }}>
      <article style={{ maxWidth: 720, margin: '0 auto', overflowWrap: 'break-word' }}>
        <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, marginBottom: 48, flexWrap: 'wrap' }}>
          <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', margin: '-10px 0', textDecoration: 'none' }}>
            <LogoMark size={20} />
            <span style={{ font: '500 var(--fs-sm) var(--font-mono)', letterSpacing: '0.18em', textTransform: 'uppercase', color: 'var(--ink-2)' }}>авторская студия</span>
          </Link>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <Link to="/demo" className="btn btn--sm">Демо</Link>
            <Link to="/login?tab=signup" className="btn btn--primary btn--sm">Начать бесплатно</Link>
          </div>
        </header>

        <p style={{ font: '500 var(--fs-label) var(--font-mono)', letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--accent)', marginBottom: 12 }}>
          Импорт рукописи · DOCX, TXT, Markdown
        </p>
        <h1 style={{ font: '600 clamp(28px, 4.5vw, 42px)/1.12 var(--font-serif)', letterSpacing: '-0.02em', color: 'var(--ink)', marginBottom: 16 }}>
          Перенос рукописи из Word в главы книги
        </h1>
        <p style={{ font: '400 var(--fs-lg)/1.65 var(--font-serif)', color: 'var(--ink-2)', marginBottom: 36 }}>
          Если роман уже начат в Microsoft Word, LibreOffice или Google Docs, не нужно копировать главы по одной.
          Загрузите файл <code>.docx</code> — студия разберёт его по заголовкам, соберёт оглавление и покажет
          предпросмотр глав до сохранения.
        </p>

        <section
          ref={picker}
          className={manuscript.dragOver ? 'idocx idocx--over' : 'idocx'}
          aria-labelledby="idocx-title"
          {...manuscript.dropProps}
        >
          <h2 id="idocx-title">Откройте рукопись и посмотрите главы</h2>
          <div className="idocx__actions">
            {opened && (
              <button ref={primary} type="button" className="btn btn--primary" onClick={manuscript.save} disabled={saving || reading}>
                Сохранить как книгу
              </button>
            )}
            <button
              ref={opened ? undefined : primary}
              type="button"
              className={opened ? 'btn' : 'btn btn--primary'}
              onClick={manuscript.pick}
              aria-busy={reading}
            >
              {reading && <span className="btn-spinner" aria-hidden="true" />}
              {reading ? 'Читаем файл…' : opened ? 'Другой файл' : 'Выбрать файл'}
            </button>
            <input {...manuscript.inputProps} />
          </div>
          <p className="idocx__hint">
            {opened
              ? 'После входа рукопись откроется в студии по главам, там их можно склеить или разделить. Входите в этом же браузере: файл хранится только в нём и не дольше суток.'
              : <>DOCX, TXT, Markdown, FB2 и EPUB до 20 МБ<span className="idocx__drag">, можно перетащить сюда</span>. Файл читает ваш браузер, на сервер он не уходит.</>}
          </p>

          {error && <p ref={revealMessage} className="idocx__error" role="alert">{error}</p>}
          {notice && (
            <div ref={revealMessage} className="idocx__notice" role="alert">
              <p>{notice}</p>
              <button type="button" className="btn" onClick={manuscript.proceed}>Продолжить</button>
            </div>
          )}

          {/* Область объявления стоит всегда: появившуюся вместе с текстом диктор пропускает. */}
          <p className="idocx__summary" role="status">
            {book && `Глав: ${book.chapters.length}. Объём: ${formatSheets(book.chars)} ${sheetUnit(book.chars)}, ${chars(book.chars)}.`}
          </p>
          {book && listed && (
            <div className="ym-hide-content">
              <h3>{book.title}</h3>
              <ol className="idocx__chapters">
                {listed.map((chapter, i) => (
                  <li key={i}><span>{chapter.title}</span><span>{chars(chapter.chars)}</span></li>
                ))}
              </ol>
              {listed.length < book.chapters.length && (
                <button type="button" className="idocx__more" onClick={() => setAllChapters(true)}>
                  Все главы: {book.chapters.length}
                </button>
              )}
            </div>
          )}
        </section>

        <section style={{ marginBottom: 32 }}>
          <h2 style={{ font: '600 var(--fs-title)/1.25 var(--font-serif)', color: 'var(--ink)', marginBottom: 12 }}>
            Как заголовки Word становятся оглавлением
          </h2>
          <p style={{ font: '400 var(--fs-md)/1.7 var(--font-ui)', color: 'var(--ink-2)', marginBottom: 12 }}>
            При чтении <code>.docx</code> студия опирается на стили <strong>Заголовок 1</strong> и{' '}
            <strong>Заголовок 2</strong>, а если заголовки оформлены обычным текстом — распознаёт строки вида
            «Глава 1», «Пролог», «Эпилог» и «Часть».
          </p>
          <p style={{ font: '400 var(--fs-md)/1.7 var(--font-ui)', color: 'var(--ink-2)', margin: 0 }}>
            Перед добавлением книги открывается предпросмотр структуры: в нём можно склеить случайно разбитые
            фрагменты и разделить длинную главу в нужном месте.
          </p>
        </section>

        <section style={{ marginBottom: 32 }}>
          <h2 style={{ font: '600 var(--fs-title)/1.25 var(--font-serif)', color: 'var(--ink)', marginBottom: 12 }}>
            Что переносится из документа
          </h2>
          <ul style={{ listStyle: 'disc', font: '400 var(--fs-md)/1.75 var(--font-ui)', color: 'var(--ink-2)', margin: 0, paddingLeft: 20 }}>
            <li>Абзацы, полужирный, курсив, подчёркивание, списки и выравнивание.</li>
            <li>Иллюстрации из документа и их описания (<code>alt</code>) — они попадают в нужные главы и сохраняются при обратном экспорте.</li>
            <li>Сноски Word — переносятся в конец соответствующей главы, чтобы текст не потерялся.</li>
            <li>Объём рукописи и каждой главы виден здесь же, после выбора файла. Если файла под рукой нет, по числу знаков посчитает <Link to="/avtorskiy-list" style={{ color: 'var(--accent)' }}>калькулятор авторских листов</Link>.</li>
            <li>Импорт DOCX, TXT и Markdown доступен бесплатно; импорт EPUB и FB2 входит в тариф Pro.</li>
            <li>Нужна только готовая книга для читалки? Её соберёт <Link to="/docx-v-fb2" style={{ color: 'var(--accent)' }}>конвертер Word в FB2 и EPUB</Link>.</li>
          </ul>
        </section>

        <section
          style={{
            marginBottom: 36,
            padding: '20px 22px',
            background: 'var(--surface)',
            border: '1px solid var(--border-soft)',
            borderRadius: 12,
          }}
        >
          <h2 style={{ font: '600 var(--fs-lg)/1.3 var(--font-serif)', color: 'var(--ink)', margin: '0 0 10px' }}>
            Честно про таблицы, правки и комментарии
          </h2>
          <ul style={{ listStyle: 'disc', font: '400 var(--fs-md)/1.7 var(--font-ui)', color: 'var(--ink-2)', margin: 0, paddingLeft: 20 }}>
            <li><strong>Таблицы Word</strong> при импорте становятся обычным текстом: каждая строка таблицы — одна строка, ячейки разделены знаком «|». Сетка строк и столбцов не сохраняется.</li>
            <li><strong>Исправления из режима рецензирования</strong> будут приняты: вставленное останется, удалённое пропадёт. Если с какими-то правками вы не согласны, отклоните их в Word до загрузки.</li>
            <li><strong>Комментарии на полях не переносятся</strong>. Если они нужны, сохраните исходный файл. О таблицах, правках и комментариях студия предупредит в окне импорта, до создания книги.</li>
            <li>Если вы переносите проект из Scrivener, сначала выгрузите его в DOCX. Чем студия отличается от Scrivener и Word, показано в <Link to="/programmy-dlya-pisateley" style={{ color: 'var(--accent)' }}>сравнении программ для писателей</Link>.</li>
          </ul>
        </section>

        <div
          style={{
            display: 'flex',
            gap: 12,
            flexWrap: 'wrap',
            alignItems: 'center',
            paddingTop: 24,
            borderTop: '1px solid var(--border-soft)',
          }}
        >
          <button type="button" className="btn btn--primary" onClick={toPicker}>Загрузить рукопись бесплатно</button>
          <Link to="/demo" className="btn">Попробовать демо без регистрации</Link>
          <Link to="/svyazi-personazhey" className="tap-area" style={{ marginLeft: 'auto', font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--accent)', textDecoration: 'none' }}>
            Связи персонажей по главам →
          </Link>
        </div>
      </article>
    </div>
  );
}
