import { Link } from 'react-router-dom';
import { LogoMark } from './LogoMark';

// Верхняя полоса демо: говорит, что здесь можно, и ведёт на регистрацию.
// Кнопка стоит сразу за текстом: у правого края широкого экрана её не замечали.
export function DemoBanner({ readOnly = false }: { readOnly?: boolean }) {
  return (
    <div className="demo-banner">
      <LogoMark size={18} />
      <span className="demo-banner__title">Демо-книга</span>
      <span className="demo-banner__desc">
        {readOnly
          ? 'Режим чтения: править можно в своей книге.'
          : 'Пишите прямо в тексте, изменения не сохранятся.'}
      </span>
      <Link to="/login?tab=signup" className="btn btn--primary demo-banner__cta">
        Начать свою книгу бесплатно
      </Link>
    </div>
  );
}
