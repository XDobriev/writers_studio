// Поисковая страница «Программы для писателей». Описание: docs/features/writing-apps.md.
import { Link } from 'react-router-dom';
import { LogoMark } from '../components/LogoMark';
import { RelationsScene } from '../components/RelationsScene';
import { WritingAppsTable } from '../components/WritingAppsTable';
import { WRITING_APPS } from '../data/writingApps';
import { trackGoal } from '../lib/analytics';
import { breadcrumbJsonLd, useJsonLd } from '../lib/useJsonLd';
import { usePageMeta } from '../lib/usePageMeta';
import '../styles/author-sheet.css';
import '../styles/writing-apps.css';

const FAQ = [
  {
    q: 'Какая программа для писателей полностью бесплатная?',
    a: 'Novelist на телефоне, yWriter на Windows и базовая версия Story Architect. Google Документы и Word в браузере тоже бесплатны, но карточек героев в них нет.',
  },
  {
    q: 'Есть ли Scrivener на русском?',
    a: 'В версии для Mac русского интерфейса нет. Для Windows мы не нашли у разработчика списка языков, поэтому проверьте его за 30 дней пробного периода.',
  },
  {
    q: 'Как перенести книгу из другой программы?',
    a: 'Сохраните рукопись в DOCX и загрузите в студию: заголовки станут главами. Карточки и заметки придётся перенести вручную.',
  },
  {
    q: 'Почему здесь нет сервисов, где книгу пишет нейросеть?',
    a: 'Мы сравнили программы, в которых книгу пишет сам автор. В «Столе Писателя» есть помощник на искусственном интеллекте, но его можно отключить.',
  },
] as const;

export default function WritingAppsPage() {
  usePageMeta({
    title: 'Программы для писателей и приложения для написания книг: сравнение',
    description: 'Сравнили Авторскую студию, Scrivener, Word, Google Документы, Story Architect, yWriter, Novelist и Стол Писателя: цена, русский язык, телефон, работа без интернета, карточки героев.',
    path: '/programmy-dlya-pisateley',
    preview: {
      title: 'Программы для писателей: сравнение',
      description: 'Отметьте, что для вас важно, и подходящие программы поднимутся наверх.',
    },
  });
  useJsonLd('breadcrumb', breadcrumbJsonLd('Программы для писателей', '/programmy-dlya-pisateley'));

  return (
    <div className="as asheet-page">
      <header className="asheet-page__top">
        <Link to="/" className="asheet-page__brand"><LogoMark size={20} /><span>авторская студия</span></Link>
        <Link to="/login" className="btn">Войти</Link>
      </header>

      <main>
        <h1>Программы для писателей</h1>
        <p className="asheet-page__lead">
          Приложения для написания книг на компьютере и телефоне. Отметьте, что для вас важно, и подходящие
          поднимутся наверх. Одна из восьми программ наша, поэтому пишем и о том, когда лучше взять другую.
        </p>
        <WritingAppsTable />

        <section className="wapps-scene">
          <h2>Что студия помнит за вас</h2>
          <p>
            В большом романе трудно удержать, кто кому кем приходится в этой главе. Откройте главы по очереди
            и посмотрите на отношения Иней и Лето из учебной книги.
          </p>
          <RelationsScene />
          <div className="wapps-scene__act">
            <Link to="/demo" className="btn btn--primary" onClick={() => trackGoal('apps_demo_click')}>Открыть эту книгу в демо</Link>
            <Link to="/import-docx" className="btn" onClick={() => trackGoal('apps_import_click')}>Перенести рукопись из Word</Link>
          </div>
        </section>

        <section>
          <h2>Когда какая подходит</h2>
          <dl className="wapps-best">
            {WRITING_APPS.map(({ name, own, best }) => (
              <div key={name}><dt>{name}{own && <small> наш продукт</small>}</dt><dd>{best}</dd></div>
            ))}
          </dl>
        </section>

        <section className="asheet-page__faq">
          <h2>Вопросы</h2>
          {FAQ.map(({ q, a }, i) => (
            <details key={q} open={i === 0}><summary>{q}</summary><p>{a}</p></details>
          ))}
        </section>

        <p className="asheet-page__links">
          <Link to="/avtorskiy-list">Калькулятор авторских листов</Link>
          <Link to="/anketa-personazha">Анкета персонажа</Link>
          <Link to="/generator-imen">Генератор имён</Link>
          <Link to="/docx-v-fb2">Word в FB2 и EPUB</Link>
          <Link to="/svyazi-personazhey">Как вести связи героев по главам</Link>
        </p>
      </main>
    </div>
  );
}
