// Поисковая страница «Word в FB2 и EPUB». Описание: docs/features/docx-converter.md.
import { DocxConverter } from '../components/DocxConverter';
import { PublicFaq, PublicPage } from '../components/PublicPage';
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
    <PublicPage
      path="/docx-v-fb2"
      title="Word в FB2 и EPUB"
      lead="Откройте рукопись, проверьте главы и скачайте готовую книгу для читалки."
    >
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

      <PublicFaq items={FAQ} />
    </PublicPage>
  );
}
