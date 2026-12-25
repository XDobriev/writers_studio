// Поисковая страница «Генератор имён». Описание: docs/features/name-generator.md.
import { Link } from 'react-router-dom';
import { LogoMark } from '../components/LogoMark';
import { NameGenerator } from '../components/NameGenerator';
import { breadcrumbJsonLd, useJsonLd } from '../lib/useJsonLd';
import { usePageMeta } from '../lib/usePageMeta';

const FAQ = [
  {
    q: 'Можно ли взять имя в свою книгу?',
    a: 'Да, свободно и без ссылки на нас. Русские и английские имена настоящие, поэтому тёзки найдутся всегда. Вымышленное имя главного героя перед публикацией проверьте поиском: оно может совпасть с чужим персонажем.',
  },
  {
    q: 'Как генератор придумывает имена?',
    a: 'Русские и английские берёт из словаря и соединяет с фамилией. Имена для фэнтези и города складывает из частей и отбрасывает то, что трудно произнести. Нейросети здесь нет.',
  },
  {
    q: 'Подойдут ли имена для игры или ролевой?',
    a: 'Да. Нажмите на имя, скопируйте его и вставьте куда нужно.',
  },
  {
    q: 'Нужна ли регистрация?',
    a: 'Подбирать и копировать имена можно без неё. Она нужна, только чтобы сохранить героя в книгу.',
  },
] as const;

export default function NameGeneratorPage() {
  usePageMeta({
    title: 'Генератор имён для персонажей: русские, английские, фэнтези',
    description: 'Генератор имён и фамилий для героев книги: русские, английские и вымышленные для фэнтези, названия городов. Убирает имена, похожие на уже занятые. Без регистрации.',
    path: '/generator-imen',
    preview: {
      title: 'Генератор имён для героев книги',
      description: 'Русские, английские и фэнтезийные имена, названия городов. Впишите своих героев, и похожих имён не будет.',
    },
  });
  useJsonLd('breadcrumb', breadcrumbJsonLd('Генератор имён', '/generator-imen'));

  return (
    <div className="as asheet-page">
      <header className="asheet-page__top">
        <Link to="/" className="asheet-page__brand"><LogoMark size={20} /><span>авторская студия</span></Link>
        <Link to="/login" className="btn">Войти</Link>
      </header>

      <main>
        <h1>Генератор имён для героев книги</h1>
        <p className="asheet-page__lead">
          Русские, английские и вымышленные имена, названия городов. Впишите тех, кто уже есть в книге,
          и похожих на них имён в списке не будет.
        </p>
        <NameGenerator />

        <div className="asheet-page__cols">
          <section>
            <h2>Как назвать героев, чтобы их не путали</h2>
            <p>
              Начинайте имена с разных букв. Марина и Марианна в одной сцене сливаются, а Марину и Зою
              не перепутает никто.
            </p>
            <p>
              Прочитайте имя вслух вместе с фамилией и в косвенных падежах. Если на «с Аэрлинис» вы
              запнулись, запнётся и читатель.
            </p>
          </section>
          <section>
            <h2>Имя готово, остался герой</h2>
            <p>
              Нажмите на имя и выберите «Заполнить анкету»: внешность, характер, реплика. В Авторской студии
              из неё получится карточка, и она откроется прямо из текста главы.
            </p>
            <p>Первая книга и три героя в ней бесплатны. Пишете вы сами.</p>
            <Link to="/demo?view=characters" className="btn">Посмотреть героев в демо</Link>
          </section>
        </div>

        <section className="asheet-page__faq">
          <h2>Вопросы</h2>
          {FAQ.map(({ q, a }, i) => (
            <details key={q} open={i === 0}><summary>{q}</summary><p>{a}</p></details>
          ))}
        </section>

        <p className="asheet-page__links">
          <Link to="/anketa-personazha">Анкета персонажа</Link>
          <Link to="/svyazi-personazhey">Как вести связи героев по главам</Link>
          <Link to="/avtorskiy-list">Калькулятор авторских листов</Link>
          <Link to="/programmy-dlya-pisateley">Программы для писателей</Link>
        </p>
      </main>
    </div>
  );
}
