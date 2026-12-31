// Публичная справка. Названия кнопок и разделов в ответах — ровно те, что в интерфейсе:
// переименовали кнопку — поправить и здесь. Лимиты тарифов — из docs/features.md.
import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { LogoMark } from '../components/LogoMark';
import { breadcrumbJsonLd, useJsonLd } from '../lib/useJsonLd';
import { usePageMeta } from '../lib/usePageMeta';

const accent = { color: 'var(--accent)' } as const;

const TOPICS: { id: string; q: string; a: ReactNode[] }[] = [
  {
    id: 'start',
    q: 'С чего начать',
    a: [
      'Создайте книгу и пишите в «Манускрипте»: слева главы, в центре текст. Сохранять ничего не нужно, студия делает это сама. Герои, хронология и карта подождут, пока не понадобятся.',
      <>Посмотреть, как выглядит заполненная книга, можно <Link to="/demo" style={accent}>в демо</Link> или в примере романа: он открывается из окна «Новая книга» и не занимает место вашей.</>,
    ],
  },
  {
    id: 'import',
    q: 'Как перенести рукопись из Word',
    a: [
      'На полке нажмите «Импорт рукописи» и выберите файл. Студия найдёт главы по заголовкам или строкам «Глава 1» и покажет их до создания книги: лишние можно склеить, длинные разрезать.',
      <>DOCX, TXT и Markdown загружаются бесплатно, FB2 и EPUB на Pro. Старый .doc сначала сохраните в Word как .docx. <Link to="/import-docx" style={accent}>Что переносится из Word</Link></>,
    ],
  },
  {
    id: 'characters',
    q: 'Почему в тексте подсвечиваются имена',
    a: [
      'Это герои из раздела «Персонажи». Заведите карточку, и студия сама найдёт имя в главах, в том числе в падежах. Наведите на имя, чтобы открыть карточку, на телефоне коснитесь его.',
      'Если героя зовут по-разному, впишите прозвища и краткие имена в поле «Другие имена». Так же подсвечиваются места с карты и статьи энциклопедии.',
    ],
  },
  {
    id: 'relations',
    q: 'Как показать, что отношения героев меняются',
    a: [
      'Откройте героя, вкладку «Связи», и нажмите «Добавить связь». Подпись задаётся с каждой стороны: для одного это друг, для другого должник.',
      'Когда в сюжете что-то переломилось, откройте у связи «Историю», нажмите «Добавить изменение» и выберите главу. Рядом с текстом видно, кем герои приходятся друг другу к концу этой главы.',
    ],
  },
  {
    id: 'versions',
    q: 'Как вернуть прежний текст или удалённую главу',
    a: [
      'Прежний текст лежит на вкладке «Версии» в правой панели редактора. Откройте копию, сравните с нынешним текстом и нажмите «Восстановить». Бесплатно хранятся 10 последних автокопий главы, на Pro автокопии за 30 дней.',
      'Удалённая глава 30 дней ждёт в «Корзине», она в разделе «Структура».',
    ],
  },
  {
    id: 'offline',
    q: 'Можно ли писать без интернета',
    a: [
      'Да, если книгу уже открывали на этом устройстве. Чтобы все главы точно были под рукой, перед дорогой нажмите «Скачать для офлайна» на «Дэшборде» книги и дождитесь надписи «Доступна офлайн».',
      'Правки сохранятся на устройстве и отправятся, когда появится связь. Не очищайте до этого данные браузера.',
      'Если на «Дэшборде» написано «Офлайн-доступ не работает», браузер не даёт хранить текст на устройстве. Тогда не закрывайте вкладку, пока правки не отправятся.',
    ],
  },
  {
    id: 'export',
    q: 'Как скачать книгу',
    a: [
      'Кнопка «Экспорт» стоит вверху «Дэшборда» книги. TXT, HTML и Markdown бесплатно, DOCX, PDF, EPUB и FB2 на Pro.',
      'На той же странице скачивается полный архив: главы, герои, карта, хронология и заметки одним файлом. Из него книгу можно восстановить, на бесплатном тарифе в пределах его лимитов. Сам архив полный и бесплатный.',
    ],
  },
  {
    id: 'share',
    q: 'Как дать книгу почитать или писать вдвоём',
    a: [
      'Для чтения нажмите «Поделиться» под названием книги в боковом меню. Ссылка открывается без регистрации, доступ можно отозвать.',
      'Чтобы писать вместе, откройте «Соавторы» на «Дэшборде» книги и отправьте приглашение. Соавторов может быть до трёх. Одну главу лучше править по очереди.',
    ],
  },
];

const text = { font: '400 var(--fs-md)/1.7 var(--font-ui)', color: 'var(--ink-2)', margin: '0 0 10px' } as const;
const h2 = { font: '600 var(--fs-title)/1.3 var(--font-serif)', color: 'var(--ink)', margin: '0 0 10px' } as const;

export default function Help() {
  usePageMeta({
    title: 'Помощь: как пользоваться Авторской студией',
    description: 'Как перенести рукопись из Word, вести героев и их отношения, вернуть прежний текст, писать без интернета и скачать книгу.',
    path: '/help',
  });
  useJsonLd('breadcrumb', breadcrumbJsonLd('Помощь', '/help'));
  // Ссылка на один ответ (/help#export): браузер ищет якорь раньше, чем страница нарисована.
  // Если место уже нашлось само или человек прокрутил, не дёргаем.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id && window.scrollY === 0) document.getElementById(id)?.scrollIntoView({ behavior: 'instant' });
  }, []);
  return (
    <div className="as" style={{ minHeight: '100dvh', background: 'var(--bg)', padding: '56px 24px' }}>
      <main style={{ maxWidth: 680, margin: '0 auto', overflowWrap: 'break-word' }}>
        <Link to="/" style={{ display: 'inline-flex', alignItems: 'center', gap: 10, padding: '10px 0', margin: '-10px 0 38px', textDecoration: 'none' }}>
          <LogoMark size={20} />
          <span style={{ font: '500 var(--fs-sm) var(--font-mono)', letterSpacing: '0.18em', textTransform: 'uppercase', color: 'var(--ink-2)' }}>авторская студия</span>
        </Link>

        <h1 style={{ font: '600 var(--fs-display)/1.1 var(--font-serif)', letterSpacing: '-0.02em', marginBottom: 24 }}>
          Помощь
        </h1>

        <nav aria-label="Вопросы" style={{ marginBottom: 48 }}>
          <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
            {TOPICS.map(({ id, q }) => (
              <li key={id}>
                <a href={`#${id}`} style={{ ...accent, display: 'inline-block', padding: '10px 0', font: '400 var(--fs-md)/1.5 var(--font-ui)' }}>{q}</a>
              </li>
            ))}
          </ul>
        </nav>

        {TOPICS.map(({ id, q, a }) => (
          <section key={id} id={id} style={{ padding: '24px 0 14px', borderTop: '1px solid var(--border-soft)', scrollMarginTop: 16 }}>
            <h2 style={h2}>{q}</h2>
            {a.map((paragraph, i) => <p key={i} style={text}>{paragraph}</p>)}
          </section>
        ))}

        <section style={{ padding: '24px 0', borderTop: '1px solid var(--border-soft)' }}>
          <h2 style={h2}>Не нашли ответ</h2>
          <p style={text}>
            Напишите <a href="https://t.me/avtorstudio_app?direct" target="_blank" rel="noopener noreferrer" style={accent}>в Telegram</a> или
            на <a href="mailto:support@avtorstudio.com" style={accent}>support@avtorstudio.com</a>. Если что-то
            не работает, расскажите, что вы делали и что увидели. Текст рукописи присылать не нужно.
          </p>
        </section>

        <Link to="/" className="tap-area" style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)', textDecoration: 'none' }}>
          ← На главную
        </Link>
      </main>
    </div>
  );
}
