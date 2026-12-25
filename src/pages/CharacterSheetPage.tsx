// Поисковая страница «Анкета персонажа». Описание: docs/features/character-sheet.md.
import { Link } from 'react-router-dom';
import { CharacterQuestionnaire } from '../components/CharacterQuestionnaire';
import { LogoMark } from '../components/LogoMark';
import { EXAMPLE_HISTORY } from '../data/calculatorExample';
import { CHARACTER_QUESTIONS, EXAMPLE_AGE } from '../data/characterQuestions';
import { breadcrumbJsonLd, useJsonLd } from '../lib/useJsonLd';
import { usePageMeta } from '../lib/usePageMeta';

const FAQ = [
  {
    q: 'Что писать в анкете персонажа?',
    a: 'То, что повлияет на поступки: чего герой хочет, чего боится и как ведёт себя, когда всё идёт не по плану. Для внешности хватит двух-трёх деталей, которые заметят другие герои.',
  },
  {
    q: 'Чем краткая анкета отличается от полной?',
    a: 'В краткой три вопроса: внешность, характер и реплика. Её хватает для второстепенных героев. В полной добавляются внутренний мир, внешнее поведение, разрыв между ними и предыстория.',
  },
  {
    q: 'Подойдёт ли анкета для фанфика или ролевой?',
    a: 'Да. Заполните её и нажмите «Скопировать текстом»: ответы можно вставить в сообщение на форуме или в чате.',
  },
  {
    q: 'Нужна ли регистрация?',
    a: 'Заполнить, скопировать и скачать анкету можно без неё. Она нужна, только чтобы сохранить героя в книгу.',
  },
] as const;

export default function CharacterSheetPage() {
  usePageMeta({
    title: 'Анкета персонажа для книги: заполнить онлайн и скачать шаблон',
    description: 'Заполните анкету персонажа онлайн: внешность, характер, предыстория, реплика. Герой сразу появится в сцене. Шаблон и готовую анкету можно скачать в DOCX без регистрации.',
    path: '/anketa-personazha',
    preview: {
      title: 'Анкета персонажа',
      description: 'Ответьте на вопросы, и герой оживёт на странице рукописи. Краткая и полная анкета, шаблон в DOCX.',
    },
  });
  useJsonLd('breadcrumb', breadcrumbJsonLd('Анкета персонажа', '/anketa-personazha'));

  return (
    <div className="as asheet-page">
      <header className="asheet-page__top">
        <Link to="/" className="asheet-page__brand"><LogoMark size={20} /><span>авторская студия</span></Link>
        <Link to="/login" className="btn">Войти</Link>
      </header>

      <main>
        <h1>Анкета персонажа</h1>
        <p className="asheet-page__lead">
          Отвечайте на вопросы, и герой оживёт на странице рукописи. Готовую анкету можно скачать
          или сохранить в свою книгу.
        </p>
        <CharacterQuestionnaire />

        <div className="asheet-page__cols">
          <section>
            <h2>С чего начать, если герой не складывается</h2>
            <p>
              С поля «Разрыв» в полной анкете. Запишите, каким героя видят другие и что он знает о себе сам.
              Там, где ответы расходятся, обычно и начинается история.
            </p>
            <p>
              Любимый цвет и знак зодиака можно пропустить. Если ответ не меняет ни одного поступка,
              он не понадобится и в тексте.
            </p>
            <p>Нет имени? Подберите его в <Link to="/generator-imen">генераторе имён</Link>: ответы анкеты сохранятся.</p>
          </section>
          <section>
            <h2>Это карточка из студии</h2>
            <p>
              В Авторской студии у каждого героя такая же. Она открывается прямо из текста, а рядом видно,
              в каких главах герой появляется.
            </p>
            <p>Первая книга и три героя в ней бесплатны. Пишете вы сами.</p>
            <Link to="/demo?view=characters" className="btn">Посмотреть героев в демо</Link>
          </section>
        </div>

        <section className="hq-rel">
          <h2>Герои меняются по ходу книги, и студия это помнит</h2>
          <p className="asheet__muted">Кто Лето для Иней в учебной книге «Город, которого нет»</p>
          <ol>
            {EXAMPLE_HISTORY.map(({ chapter, label }) => (
              <li key={chapter}><small>Глава <span>{chapter}</span></small>{label}</li>
            ))}
          </ol>
          <p className="asheet-page__links"><Link to="/svyazi-personazhey">Как вести связи героев по главам</Link></p>
        </section>

        <section className="hq-example">
          <h2>Пример заполненной анкеты</h2>
          <p className="asheet__muted">Иней Ворон, героиня учебной книги «Город, которого нет»</p>
          <dl>
            <div><dt>Возраст</dt><dd>{EXAMPLE_AGE}</dd></div>
            {CHARACTER_QUESTIONS.map(({ id, label, example }) => <div key={id}><dt>{label}</dt><dd>{example}</dd></div>)}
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
          <Link to="/import-docx">Как перенести рукопись из Word</Link>
          <Link to="/programmy-dlya-pisateley">Программы для писателей</Link>
        </p>
      </main>
    </div>
  );
}
