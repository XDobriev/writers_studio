// Два пути из демо к своей книге: рукопись уже есть или начинаем с чистого листа.
import { Link } from 'react-router-dom';
import { trackDemoExit, type DemoPlace } from '../lib/demoAnalytics';

/** `quiet` — ссылки в строке под разделом; иначе кнопки. */
export function OwnBookLinks({ place, quiet = false }: { place: DemoPlace; quiet?: boolean }) {
  return (
    <div className={quiet ? 'own-book own-book--quiet' : 'own-book'}>
      <Link to="/import-docx" className={quiet ? 'own-book__link' : 'btn btn--primary'} onClick={() => trackDemoExit('import', place)}>Загрузить рукопись из Word</Link>
      <Link to="/login?tab=signup" className={quiet ? 'own-book__link' : 'btn'} onClick={() => trackDemoExit('signup', place)}>Начать новую книгу</Link>
    </div>
  );
}

/** Строка в конце раздела: чем он поможет в своей книге. */
export function OwnBookHint({ children }: { children: string }) {
  return (
    <footer className="own-hint">
      <p>{children}</p>
      <OwnBookLinks place="section" quiet />
    </footer>
  );
}
