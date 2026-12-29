// Общий каркас публичных страниц с инструментами: шапка, заголовок, вопросы, ссылки на соседние страницы.
// Правила вида: docs/design.md, раздел «Public pages».
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { Icon } from './Icon';
import { LogoMark } from './LogoMark';
import '../styles/author-sheet.css';

const PAGES = [
  ['/avtorskiy-list', 'Калькулятор авторских листов'],
  ['/docx-v-fb2', 'Word в FB2 и EPUB'],
  ['/import-docx', 'Как перенести рукопись из Word'],
  ['/anketa-personazha', 'Анкета персонажа'],
  ['/generator-imen', 'Генератор имён'],
  ['/svyazi-personazhey', 'Как вести связи героев по главам'],
  ['/programmy-dlya-pisateley', 'Программы для писателей'],
] as const;

/** Новости студии: в списке инструментов их нет, поэтому и ссылок на инструменты внизу у них нет. */
type NewsPath = '/changelog' | '/roadmap';

interface Props {
  /** Адрес страницы: на саму себя она не ссылается. */
  path: (typeof PAGES)[number][0] | NewsPath;
  title: string;
  lead: ReactNode;
  /** Страница рассказывает о студии: в шапке рядом с регистрацией ещё и демо. */
  demo?: boolean;
  children: ReactNode;
}

export function PublicPage({ path, title, lead, demo, children }: Props) {
  const { session } = useAuth();
  return (
    <div className="as asheet-page">
      <header className="asheet-page__top">
        <Link to="/" className="asheet-page__brand"><LogoMark size={20} /><span>авторская студия</span></Link>
        {/* Вошедшему «Начать бесплатно» говорило бы, что его выкинуло из аккаунта. Без заливки: главная кнопка стоит ниже. */}
        {session ? <Link to="/books" className="btn">К полке</Link> : (
          <div className="asheet-page__nav">
            {demo && <Link to="/demo" className="btn btn--ghost asheet-page__demo">Демо</Link>}
            <Link to="/login?tab=signup" className="btn"><span>Начать<span className="asheet-page__rest"> бесплатно</span></span></Link>
          </div>
        )}
      </header>

      <main>
        <h1>{title}</h1>
        <p className="asheet-page__lead">{lead}</p>
        {children}
        {PAGES.some(([to]) => to === path) && (
          <nav className="asheet-page__links" aria-label="Другие страницы для авторов">
            {PAGES.filter(([to]) => to !== path).map(([to, label]) => <Link key={to} to={to}>{label}</Link>)}
          </nav>
        )}
      </main>
    </div>
  );
}

export function PublicFaq({ items }: { items: readonly { q: string; a: string }[] }) {
  return (
    <section className="asheet-page__faq">
      <h2>Вопросы</h2>
      {items.map(({ q, a }, i) => (
        <details key={q} open={i === 0}><summary>{q}<Icon name="chevd" size={16} /></summary><p>{a}</p></details>
      ))}
    </section>
  );
}
