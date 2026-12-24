// Поисковая страница «Импорт рукописи из Word (DOCX)» (G-22).
import { Link } from 'react-router-dom';
import { LogoMark } from '../components/LogoMark';
import { usePageMeta } from '../lib/usePageMeta';
import { breadcrumbJsonLd, useJsonLd } from '../lib/useJsonLd';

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

  return (
    <div className="as" style={{ minHeight: '100dvh', background: 'var(--bg)', padding: '56px 24px 80px' }}>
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
            <li>Объём рукописи и каждой главы можно узнать до регистрации: <Link to="/avtorskiy-list" style={{ color: 'var(--accent)' }}>калькулятор авторских листов</Link>.</li>
            <li>Импорт DOCX, TXT и Markdown доступен бесплатно; импорт EPUB и FB2 входит в тариф Pro.</li>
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
            <li><strong>Комментарии на полях не переносятся</strong>. Если они нужны, сохраните исходный файл. О таблицах, правках и комментариях студия предупредит в окне предпросмотра.</li>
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
          <Link to="/login?tab=signup" className="btn btn--primary">Загрузить рукопись бесплатно</Link>
          <Link to="/demo" className="btn">Попробовать демо без регистрации</Link>
          <Link to="/svyazi-personazhey" className="tap-area" style={{ marginLeft: 'auto', font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--accent)', textDecoration: 'none' }}>
            Связи персонажей по главам →
          </Link>
        </div>
      </article>
    </div>
  );
}
