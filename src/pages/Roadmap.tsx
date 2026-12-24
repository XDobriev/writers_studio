// Публичная дорожная карта. «Сделано» — только с настоящими датами из Git и «Истории изменений».
// Сроков для будущего не пишем: обещание без даты честнее сорванной.
import { Link } from 'react-router-dom';
import { LogoMark } from '../components/LogoMark';
import { breadcrumbJsonLd, useJsonLd } from '../lib/useJsonLd';
import { usePageMeta } from '../lib/usePageMeta';

const PLANS = [
  {
    title: 'В работе',
    items: [
      ['Генератор имён', 'Имена героев и названия городов из словарей и правил, без нейросети. Будет избегать имён, похожих на уже занятые в книге.'],
      ['Полный архив книги', 'Один файл со всем содержимым: главы, герои и их отношения, карта, хронология, заметки и картинки. Из него можно будет восстановить книгу.'],
    ],
  },
  {
    title: 'Дальше',
    items: [
      ['Энциклопедия мира', 'Статьи о фракциях, артефактах, терминах и законах мира, с подсказками прямо в тексте главы.'],
    ],
  },
] as const;

const DONE = [
  ['Декабрь 2026', [
    'Поиск и замена по всей книге',
    'Соавторы: до трёх человек на книгу',
    'Корзина для удалённых глав',
    'Другая глава рядом с текстом',
    'Места с карты подсвечиваются в главах',
    'Калькулятор авторских листов и анкета персонажа без регистрации',
  ]],
  ['Ноябрь 2026', ['Работа без интернета', 'История отношений героев по главам', 'Семь дней Pro без карты']],
  ['Октябрь 2026', ['Импорт рукописи из Word, FB2, EPUB и текста с разбивкой на главы']],
  ['Июль 2026', ['Серии книг: герои, карта и хронология переходят в следующий том', 'Демо без регистрации']],
  ['Июнь 2026', ['Экспорт в PDF', 'Карточка героя по наведению на имя в тексте']],
  ['Май 2026', ['Начало разработки: редактор, герои, хронология, карта мира, экспорт, версии глав и ссылка для чтения']],
] as const;

const h2 = { font: '600 var(--fs-headline)/1.3 var(--font-serif)', color: 'var(--ink)', margin: '0 0 16px' } as const;

export default function Roadmap() {
  usePageMeta({
    title: 'Дорожная карта — Авторская студия',
    description: 'Что уже сделано в Авторской студии, над чем идёт работа и что будет дальше: генератор имён, полный архив книги, энциклопедия мира.',
    path: '/roadmap',
  });
  useJsonLd('breadcrumb', breadcrumbJsonLd('Дорожная карта', '/roadmap'));
  return (
    <div className="as" style={{ minHeight: '100dvh', background: 'var(--bg)', padding: '56px 24px' }}>
      <main style={{ maxWidth: 680, margin: '0 auto', overflowWrap: 'break-word' }}>
        <Link to="/" style={{ display: 'inline-flex', alignItems: 'center', gap: 10, padding: '10px 0', margin: '-10px 0 38px', textDecoration: 'none' }}>
          <LogoMark size={20} />
          <span style={{ font: '500 var(--fs-sm) var(--font-mono)', letterSpacing: '0.18em', textTransform: 'uppercase', color: 'var(--ink-2)' }}>авторская студия</span>
        </Link>

        <h1 style={{ font: '600 var(--fs-display)/1.1 var(--font-serif)', letterSpacing: '-0.02em', marginBottom: 12 }}>
          Дорожная карта
        </h1>
        <p style={{ font: '400 var(--fs-lg)/1.6 var(--font-ui)', color: 'var(--ink-2)', marginBottom: 48 }}>
          Над чем мы работаем и что уже готово. Сроков не обещаем, а порядок может измениться: многое решают
          письма авторов.
        </p>

        {PLANS.map(({ title, items }) => (
          <section key={title} style={{ marginBottom: 44 }}>
            <h2 style={h2}>{title}</h2>
            <dl style={{ margin: 0 }}>
              {items.map(([name, text]) => (
                <div key={name} style={{ padding: '14px 0', borderTop: '1px solid var(--border-soft)' }}>
                  <dt style={{ font: '600 var(--fs-title)/1.4 var(--font-serif)', color: 'var(--ink)' }}>{name}</dt>
                  <dd style={{ margin: '4px 0 0', font: '400 var(--fs-md)/1.7 var(--font-ui)', color: 'var(--ink-2)' }}>{text}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}

        <section>
          <h2 style={h2}>Сделано</h2>
          {DONE.map(([month, items]) => (
            <div key={month} style={{ padding: '14px 0', borderTop: '1px solid var(--border-soft)' }}>
              <h3 style={{ font: '500 var(--fs-md) var(--font-ui)', color: 'var(--ink)', margin: '0 0 6px' }}>{month}</h3>
              <ul style={{ margin: 0, paddingLeft: 20, listStyle: 'disc', font: '400 var(--fs-md)/1.7 var(--font-ui)', color: 'var(--ink-2)' }}>
                {items.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </div>
          ))}
          <p style={{ font: '400 var(--fs-md)/1.7 var(--font-ui)', color: 'var(--ink-2)', margin: '10px 0 0' }}>
            Подробности по датам есть в <Link to="/changelog" style={{ color: 'var(--accent)' }}>истории изменений</Link>.
          </p>
        </section>

        <div style={{ marginTop: 48, paddingTop: 24, borderTop: '1px solid var(--border-soft)', display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <a href="mailto:hello@avtorstudio.com" className="btn btn--primary" style={{ height: 44 }}>Предложить свою идею</a>
          <Link to="/demo" className="btn" style={{ height: 44 }}>Попробовать демо без регистрации</Link>
        </div>
      </main>
    </div>
  );
}
