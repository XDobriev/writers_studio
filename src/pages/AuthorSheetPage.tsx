// Поисковая страница «Калькулятор авторских листов». Описание: docs/features/author-sheet.md.
import { Link } from 'react-router-dom';
import { AuthorSheetCalculator } from '../components/AuthorSheetCalculator';
import { LogoMark } from '../components/LogoMark';
import { a4Pages, SHEET_CHARS } from '../lib/authorSheets';
import { breadcrumbJsonLd, useJsonLd } from '../lib/useJsonLd';
import { usePageMeta } from '../lib/usePageMeta';

const FAQ = [
  {
    q: 'Что такое авторский лист?',
    a: 'Единица объёма рукописи: 40 000 знаков прозы вместе с пробелами и знаками препинания. Для стихов это 700 строк, для иллюстраций 3 000 см².',
  },
  {
    q: 'Чем он отличается от печатного листа?',
    a: 'Авторский лист измеряет текст, печатный измеряет бумагу. Сколько авторских листов войдёт в печатный, зависит от формата книги и шрифта.',
  },
  {
    q: 'Сколько авторских листов в романе?',
    a: 'Единой нормы нет, объём задаёт издательство или площадка. Проверьте условия там, куда собираетесь отправить рукопись.',
  },
  {
    q: 'Где посмотреть число знаков в Word?',
    a: 'Откройте «Рецензирование», затем «Статистика», и возьмите строку «Знаков (с пробелами)». Сноски Word учитывает по отдельной галочке в том же окне.',
  },
] as const;

export default function AuthorSheetPage() {
  usePageMeta({
    title: 'Калькулятор авторских листов онлайн: по знакам и из файла',
    description: 'Сколько авторских листов в рукописи: введите число знаков или откройте файл Word. Покажем объём всей книги, каждой главы и страницы А4. Бесплатно, без регистрации.',
    path: '/avtorskiy-list',
    preview: {
      title: 'Калькулятор авторских листов',
      description: 'Объём всей рукописи и каждой главы: по числу знаков или из файла Word. Файл остаётся на вашем устройстве.',
    },
  });
  useJsonLd('breadcrumb', breadcrumbJsonLd('Калькулятор авторских листов', '/avtorskiy-list'));

  return (
    <div className="as asheet-page">
      <header className="asheet-page__top">
        <Link to="/" className="asheet-page__brand"><LogoMark size={20} /><span>авторская студия</span></Link>
        <Link to="/login" className="btn">Войти</Link>
      </header>

      <main>
        <h1>Калькулятор авторских листов</h1>
        <p className="asheet-page__lead">
          Введите число знаков или откройте рукопись: посчитаем всю книгу и каждую главу.
        </p>
        <AuthorSheetCalculator />

        <div className="asheet-page__cols">
          <section>
            <h2>Это окно и есть студия</h2>
            <p>
              Так книга выглядит в Авторской студии: главы, текст и герои на одном экране. Студия помнит,
              кто есть кто и что изменилось между третьей главой и пятой. Пишете вы сами.
            </p>
            <p>
              <Link to="/import-docx">Рукопись из Word</Link> переносится по главам. Первая книга бесплатна,
              писать можно и без интернета.
            </p>
            <Link to="/demo" className="btn">Посмотреть студию без регистрации</Link>
          </section>
          <section>
            <h2>Сколько знаков в авторском листе</h2>
            <table>
              <thead><tr><th scope="col">Авторских листов</th><th scope="col">Знаков с пробелами</th><th scope="col">Страниц А4</th></tr></thead>
              <tbody>
                {[1, 5, 10, 15].map((sheets) => (
                  <tr key={sheets}>
                    <td>{sheets}</td>
                    <td>{(sheets * SHEET_CHARS).toLocaleString('ru')}</td>
                    <td>{a4Pages(sheets * SHEET_CHARS)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="asheet__foot">
              Страница А4: 1 800 знаков. В изданной книге страниц будет другое число: оно зависит от формата и шрифта.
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
          <Link to="/docx-v-fb2">Word в FB2 и EPUB</Link>
          <Link to="/svyazi-personazhey">Как вести связи героев по главам</Link>
          <Link to="/anketa-personazha">Анкета персонажа</Link>
          <Link to="/generator-imen">Генератор имён</Link>
          <Link to="/programmy-dlya-pisateley">Программы для писателей</Link>
        </p>
      </main>
    </div>
  );
}
