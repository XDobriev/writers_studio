// Переход между «Историей изменений» и «Дорожной картой».
import { Link } from 'react-router-dom';

const TABS = [['/changelog', 'История изменений'], ['/roadmap', 'Дорожная карта']] as const;

export function NewsTabs({ current }: { current: (typeof TABS)[number][0] }) {
  return (
    <nav className="news-tabs" aria-label="Новости студии">
      {TABS.map(([to, label]) => <Link key={to} to={to} aria-current={to === current ? 'page' : undefined}>{label}</Link>)}
    </nav>
  );
}
