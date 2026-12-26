// Поисковая страница «Word в FB2 и EPUB». Описание: docs/features/docx-converter.md.
import { Link } from 'react-router-dom';
import { DocxConverter } from '../components/DocxConverter';
import { LogoMark } from '../components/LogoMark';
import { breadcrumbJsonLd, useJsonLd } from '../lib/useJsonLd';
import { usePageMeta } from '../lib/usePageMeta';

const FAQ = [
  {
    q: 'Куда уходит моя рукопись?',
    a: 'Никуда. Файл читает и собирает ваш браузер, на сервер текст не отправляется.',
  },
  {
    q: 'Можно ли загрузить .doc или PDF?',
    a: 'Нет. Файл .doc откройте в Word или Google Документах и сохраните как .docx. Из PDF главы и абзацы надёжно не восстановить.',
  },
  {
    q: 'Это бесплатно?',
    a: 'Да, без регистрации и без ограничения на число книг.',
  },
  {
    q: 'Чем это отличается от студии?',
    a: 'Здесь вы получаете готовый файл. В студии книгу пишут: главы, герои, хронология и прошлые версии текста лежат рядом. Скачать FB2 и EPUB из студии можно на тарифе Pro.',
  },
] as const;

/** Сверено 27.12.2026 с сайтами PocketBook, Apple и Amazon. Новую строку добавлять только с источником. */
const READERS = [
  ['Читалки PocketBook', 'да', 'да'],
  ['Приложение «Книги» на iPhone и iPad', 'нет', 'да'],
  ['Kindle через Send to Kindle', 'нет', 'да'],
] as const;

export default function DocxToFb2Page() {
  usePageMeta({
    title: 'Конвертер DOCX в FB2 и EPUB онлайн: Word в книгу бесплатно',
    description: 'Переведите рукопись из Word (DOCX) в FB2 или EPUB: проверьте главы, добавьте обложку и скачайте книгу. Бесплатно и без регистрации, файл остаётся на вашем устройстве.',
    path: '/docx-v-fb2',
    preview: {
      title: 'Word в FB2 и EPUB',
      description: 'Откройте рукопись, проверьте главы и скачайте готовую книгу для читалки. Без регистрации.',
    },
  });
  useJsonLd('breadcrumb', breadcrumbJsonLd('Word в FB2 и EPUB', '/docx-v-fb2'));

  return (
    <div className="as asheet-page">
      <header className="asheet-page__top">
        <Link to="/" className="asheet-page__brand"><LogoMark size={20} /><span>авторская студия</span></Link>
        <Link to="/login" className="btn">Войти</Link>
      </header>

      <main>
        <h1>Word в FB2 и EPUB</h1>
        <p className="asheet-page__lead">
          Откройте рукопись, проверьте главы и скачайте готовую книгу для читалки.
        </p>
        <DocxConverter />

        <div className="asheet-page__cols">
          <section>
            <h2>FB2 или EPUB</h2>
            <table className="conv-readers">
              <thead><tr><th scope="col">Где читать</th><th scope="col">FB2</th><th scope="col">EPUB</th></tr></thead>
              <tbody>
                {READERS.map(([where, fb2, epub]) => <tr key={where}><td>{where}</td><td>{fb2}</td><td>{epub}</td></tr>)}
              </tbody>
            </table>
            <p className="asheet__foot">
              Не знаете, что просит читатель или площадка, скачайте оба файла: главы и обложка в них одинаковые.
            </p>
          </section>
          <section>
            <h2>Чтобы главы нашлись сами</h2>
            <p>
              Отметьте их названия в Word стилем «Заголовок 1». Если стилей нет, подойдут строки «Глава 1»,
              «Пролог» или «Эпилог».
            </p>
            <p>
              В книгу переходят курсив, полужирный, списки, сноски и картинки. Таблицы становятся строками
              текста, комментарии с полей не попадают.
            </p>
          </section>
        </div>

        <section className="asheet-page__faq">
          <h2>Вопросы</h2>
          {FAQ.map(({ q, a }, i) => (
            <details key={q} open={i === 0}><summary>{q}</summary><p>{a}</p></details>
          ))}
        </section>

        <p className="asheet-page__links">
          <Link to="/import-docx">Как перенести рукопись из Word</Link>
          <Link to="/avtorskiy-list">Калькулятор авторских листов</Link>
          <Link to="/anketa-personazha">Анкета персонажа</Link>
          <Link to="/generator-imen">Генератор имён</Link>
          <Link to="/programmy-dlya-pisateley">Программы для писателей</Link>
        </p>
      </main>
    </div>
  );
}
