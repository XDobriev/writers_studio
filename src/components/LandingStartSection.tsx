import { Link } from 'react-router-dom';
import { trackGoal } from '../lib/analytics';
import { SectionLabel } from './LandingSectionLabel';

/** Два входа в студию: готовая рукопись или только замысел. */
export function LandingStart() {
  return (
    <section id="start" style={{ padding: 'clamp(56px,7vw,96px) clamp(20px,4vw,56px)', background: 'var(--bg-deep)', borderTop: '1px solid var(--border-soft)' }}>
      <div className="lnd-max">
        <SectionLabel title="Начните с того, что у вас есть" />
        <div className="lnd-start">
          <div>
            <h3>Рукопись в Word</h3>
            <p>
              Загрузите файл, и студия разобьёт его на главы. Проверьте разбивку, а потом выберите, кого
              из найденных в тексте героев добавить в картотеку.
            </p>
            <Link to="/import-docx" className="lnd-more-link">Как перенести рукопись из Word</Link>
          </div>
          <div>
            <h3>Только замысел</h3>
            <p>
              Дайте книге рабочее название и пишите первую главу. Героев и места добавите, когда понадобятся.
            </p>
            <Link to="/login?tab=signup" className="lnd-more-link" onClick={() => trackGoal('cta_signup_start')}>Начать новую книгу</Link>
          </div>
        </div>
      </div>
    </section>
  );
}
