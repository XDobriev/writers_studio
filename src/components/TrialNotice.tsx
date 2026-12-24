import { useState } from 'react';
import { useAuth } from '../lib/auth';
import { dismissTrialNotice, isTrialNoticeDismissed, trialNotice } from '../lib/proTrial';
import { useProfile } from '../lib/queries';
import { Icon } from './Icon';
import { UpgradeModal } from './UpgradeModal';

/** Проба Pro включилась или закончилась: карточка на полке и в обзоре книги, над рукописью её нет. */
export function TrialNotice() {
  const { user } = useAuth();
  const { data: profile } = useProfile(user?.id);
  const [closed, setClosed] = useState<string | null>(null);
  const [plansOpen, setPlansOpen] = useState(false);

  const notice = trialNotice(profile);
  if (!user || !notice || closed === notice.kind || isTrialNoticeDismissed(user.id, notice.kind)) return null;

  const active = notice.kind === 'active';
  const until = new Date(notice.endsAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });

  return (
    <section className="trial-note" aria-labelledby="trial-note-title">
      <button
        type="button"
        className="trial-note__close"
        aria-label="Скрыть сообщение о пробной неделе"
        onClick={() => { dismissTrialNotice(user.id, notice.kind); setClosed(notice.kind); }}
      >
        <Icon name="close" size={16} />
      </button>
      <h2 id="trial-note-title" className="trial-note__title">
        {active ? `Pro включён до ${until}` : 'Пробная неделя Pro закончилась'}
      </h2>
      <p className="trial-note__text">
        {active
          ? 'Это бесплатная неделя, карта не нужна. Героев, событий и книг можно добавлять сколько угодно, а рукопись скачать в DOCX, EPUB, FB2 и PDF. Потом всё написанное останется, но добавлять новое сверх бесплатного лимита будет нельзя, а у каждой главы сохранятся 10 последних автокопий.'
          : 'Всё написанное на месте, его можно читать и править. Чтобы добавлять героев, события и книги сверх бесплатного лимита и скачивать рукопись в DOCX, EPUB, FB2 и PDF, нужен Pro.'}
      </p>
      {!active && <button type="button" className="btn" onClick={() => setPlansOpen(true)}>Посмотреть тарифы</button>}
      {plansOpen && <UpgradeModal onClose={() => setPlansOpen(false)} />}
    </section>
  );
}
