import { Link } from 'react-router-dom';
import { trackDemoExit } from '../lib/demoAnalytics';
import { Icon } from './Icon';
import { LogoMark } from './LogoMark';

// Верхняя полоса демо: чьё оно, что в нём можно, и вход в свою книгу. По ссылке из поста посетитель
// попадает сюда минуя лендинг: на телефоне, где бокового меню с названием нет, студия названа здесь.
// Кнопка стоит сразу за текстом: у правого края широкого экрана её не замечали.
export function DemoBanner({ onOpenGuide }: {
  /** Нет — подсказки уже открыты. */
  onOpenGuide?: () => void;
}) {
  return (
    <div className="demo-banner">
      <Link to="/" className="demo-banner__brand" aria-label="Авторская студия, на главную">
        <LogoMark size={18} />
        <span className="demo-banner__wide">Демо-книга</span>
        <span className="demo-banner__phone">Авторская студия</span>
      </Link>
      <span className="demo-banner__desc">Пробуйте всё: изменения не сохранятся.</span>
      {onOpenGuide && (
        <button type="button" className="demo-banner__guide" onClick={onOpenGuide} title="Что попробовать" aria-label="Что попробовать">
          <Icon name="help" size={16} /> <span className="demo-banner__wide">Что попробовать</span>
        </button>
      )}
      <Link to="/login?tab=signup" className="btn btn--primary demo-banner__cta" onClick={() => trackDemoExit('signup', 'banner')}>
        <span className="demo-banner__wide">Начать свою книгу бесплатно</span>
        <span className="demo-banner__phone">Своя книга</span>
      </Link>
    </div>
  );
}
