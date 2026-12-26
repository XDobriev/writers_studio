import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog } from './Dialog';
import { UpgradeModal } from './UpgradeModal';
import { useAuth } from '../lib/auth';
import { useProfile, QUERY_KEYS } from '../lib/queries';
import { canStartTrial, getProfile, isPaidPlan, startProTrial, type Profile } from '../lib/profiles';
import { applyTrial } from '../lib/proTrial';
import { OFFLINE_OUTBOX_EVENT } from '../lib/offlineStore';
import type { OwnerPlan } from '../lib/useBookEntitlements';

// Заголовки без номера: после пробы героев, событий и книг уже может быть больше бесплатных.
const FEATURE_TEXT: Record<string, { title: string; body: string }> = {
  characters: {
    title: 'Новые герои открываются в Pro',
    body: 'В бесплатной книге три героя. В Pro их сколько угодно. Уже заведённые карточки остаются в книге.',
  },
  timeline: {
    title: 'Новые события открываются в Pro',
    body: 'В бесплатной книге десять событий хронологии. В Pro их сколько угодно. Уже записанные события остаются в книге.',
  },
  encyclopedia: {
    title: 'Новые статьи открываются в Pro',
    body: 'В бесплатной книге десять статей энциклопедии. В Pro их сколько угодно. Уже написанные статьи остаются в книге.',
  },
  export: {
    title: 'Форматы для Word и читалок в Pro',
    body: 'DOCX, EPUB, FB2 и PDF доступны в Pro. Сейчас можно скачать HTML (открывается и в Word), Markdown или TXT.',
  },
  import: {
    title: 'Перенос из FB2 и EPUB открывается в Pro',
    body: 'В Pro можно перенести книгу из Author.Today, Литнет или читалки в формате FB2 или EPUB. Файлы DOCX, TXT и Markdown загружаются бесплатно.',
  },
  archive: {
    title: 'Весь архив восстановится в Pro',
    body: 'В бесплатной книге три героя, десять событий хронологии и десять статей энциклопедии. В Pro архив восстановится целиком: включите тариф и выберите файл ещё раз.',
  },
  books: {
    title: 'Новые книги открываются в Pro',
    body: 'Бесплатно можно вести одну книгу. В Pro их сколько угодно. Уже созданные книги остаются в аккаунте.',
  },
  sequel: {
    title: 'Продолжение серии открывается в Pro',
    body: 'Бесплатно можно вести одну книгу. В Pro вы создадите продолжение и перенесёте в него героев со связями, карту, энциклопедию, заметки и хронологию, что отметите. Главы останутся в прежней книге.',
  },
};

// Чужая книга: лимит задаёт тариф владельца, покупка Pro соавтором его не снимет.
const SHARED_BOOK_TEXT: Record<string, { title: string; body: string }> = {
  characters: {
    title: 'Лимит персонажей',
    body: 'Действует тариф владельца книги: на бесплатном плане — до 3 персонажей. Расширить лимит может только владелец.',
  },
  timeline: {
    title: 'Лимит событий',
    body: 'Действует тариф владельца книги: на бесплатном плане — до 10 событий хронологии. Расширить лимит может только владелец.',
  },
  encyclopedia: {
    title: 'Лимит статей',
    body: 'Действует тариф владельца книги: на бесплатном плане — до 10 статей энциклопедии. Расширить лимит может только владелец.',
  },
};

// Тариф владельца не пришёл (или кэш разошёлся с базой): не приписываем ему бесплатный.
const UNKNOWN_OWNER_PLAN_BODY = 'Лимит в этой книге задаёт тариф её владельца. Проверить его сейчас не удалось: обновите страницу и попробуйте ещё раз.';

const TRIAL_OFFERS: Record<string, { title: string; body: string }> = {
  characters: {
    title: 'Добавьте четвёртого героя',
    body: 'В бесплатной книге три героя. Включите 7 дней Pro без карты и заведите остальных. Когда неделя закончится, все карточки останутся в книге.',
  },
  timeline: {
    title: 'Добавьте одиннадцатое событие',
    body: 'В бесплатной книге десять событий хронологии. Включите 7 дней Pro без карты и записывайте дальше. Когда неделя закончится, все события останутся в книге.',
  },
  encyclopedia: {
    title: 'Добавьте одиннадцатую статью',
    body: 'В бесплатной книге десять статей энциклопедии. Включите 7 дней Pro без карты и пишите дальше. Когда неделя закончится, все статьи останутся в книге.',
  },
  books: {
    title: 'Начните вторую книгу',
    body: 'Бесплатно можно вести одну книгу. Включите 7 дней Pro без карты. После пробной недели обе книги останутся в аккаунте.',
  },
  sequel: {
    title: 'Начните второй том с героями первого',
    body: 'Бесплатно можно вести одну книгу. Включите 7 дней Pro без карты и создайте продолжение: перенесите героев со связями, карту, энциклопедию, заметки и хронологию, что отметите. Главы останутся в первой книге. После пробной недели обе книги останутся в аккаунте.',
  },
  archive: {
    title: 'Восстановите весь архив',
    body: 'Включите 7 дней Pro без карты: архив откроется сразу, и книга восстановится целиком. Когда неделя закончится, все персонажи, события и статьи останутся в книге.',
  },
  import: {
    title: 'Перенесите книгу из FB2 или EPUB',
    body: 'Включите 7 дней Pro без карты, и файл откроется сразу: выбирать его ещё раз не нужно. Когда неделя закончится, книга и все главы останутся у вас.',
  },
  export: {
    title: 'Нужен файл Word или книга для читалки?',
    body: 'DOCX, EPUB, FB2 и PDF открываются с Pro. Включите 7 дней без карты и скачайте книгу: файлы останутся у вас. Без Pro доступны HTML (открывается и в Word), Markdown и TXT.',
  },
};

function isTrialAlreadyUsed(e: unknown): boolean {
  const message = typeof e === 'object' && e !== null && 'message' in e ? String(e.message) : '';
  return message.includes('trial_already_used');
}

export function UpgradePrompt({
  open,
  feature,
  onClose,
  onTrialActivated,
  onBuy = onClose,
  ownerPlan = null,
}: {
  open: boolean;
  feature: string;
  onClose: () => void;
  onTrialActivated?: () => void;
  /** Окно закрыто ради покупки, а не отказа. */
  onBuy?: () => void;
  /** Тариф владельца, если книга чужая. */
  ownerPlan?: OwnerPlan | null;
}) {
  const proRef = useRef<HTMLButtonElement>(null);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [trialLoading, setTrialLoading] = useState(false);
  const [trialError, setTrialError] = useState<string | null>(null);

  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { data: profile } = useProfile(user?.id);

  const ownerText = ownerPlan ? SHARED_BOOK_TEXT[feature] : undefined;
  const sharedText = ownerText && ownerPlan !== 'free' ? { ...ownerText, body: UNKNOWN_OWNER_PLAN_BODY } : ownerText;
  const showTrialOffer = !sharedText && feature in TRIAL_OFFERS && canStartTrial(profile);

  const defaultMeta = FEATURE_TEXT[feature] ?? { title: 'Лимит Free-плана', body: 'Перейдите на Pro.' };
  const { title, body } = sharedText ?? (showTrialOffer ? TRIAL_OFFERS[feature] : defaultMeta);

  const handleStartTrial = async () => {
    setTrialLoading(true);
    setTrialError(null);
    try {
      if (!user) return;
      try {
        applyTrial(queryClient, user.id, await startProTrial());
      } catch (e) {
        // Профиль на экране устарел: проба уже включилась сама, здесь или на другом устройстве.
        if (!isTrialAlreadyUsed(e)) throw e;
        const fresh = await getProfile(user.id);
        queryClient.setQueryData<Profile | null>(QUERY_KEYS.profile(user.id), fresh);
        if (!isPaidPlan(fresh)) throw new Error('Пробная неделя Pro на этом аккаунте уже была.', { cause: e });
        window.dispatchEvent(new CustomEvent(OFFLINE_OUTBOX_EVENT));
      }
      try {
        onTrialActivated?.();
      } finally {
        onClose();
      }
    } catch (e) {
      setTrialError(e instanceof Error ? e.message : 'Не удалось активировать пробный период.');
    } finally {
      setTrialLoading(false);
    }
  };

  return (
    <>
    <Dialog open={open} onClose={onClose} label={title} width={showTrialOffer ? 420 : 380} initialFocusRef={proRef}>
      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
        <div style={{ width: 36, height: 36, borderRadius: 'var(--r-10)', background: 'color-mix(in oklch, var(--accent) 14%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          {showTrialOffer ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
              <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
            </svg>
          )}
        </div>
        <div>
          <div style={{ font: '600 var(--fs-lg) var(--font-ui)', color: 'var(--ink)', marginBottom: 6 }}>{title}</div>
          <div style={{ font: '400 var(--fs-ui)/1.6 var(--font-ui)', color: 'var(--ink-2)' }}>{body}</div>
        </div>
      </div>

      {trialError && (
        <div role="alert" style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--danger)', background: 'color-mix(in oklch, var(--danger) 10%, transparent)', border: '1px solid color-mix(in oklch, var(--danger) 30%, transparent)', borderRadius: 'var(--r-2)', padding: '8px 12px' }}>
          {trialError}
        </div>
      )}

      {sharedText ? (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button ref={proRef} className="btn btn--primary" onClick={onClose}>Понятно</button>
        </div>
      ) : showTrialOffer ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button
            ref={proRef}
            className="btn btn--primary"
            onClick={() => { void handleStartTrial(); }}
            disabled={trialLoading}
            style={{ width: '100%', justifyContent: 'center' }}
          >
            {trialLoading ? 'Включаем Pro…' : 'Включить 7 дней Pro бесплатно'}
          </button>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 2 }}>
            <button onClick={onClose} className="btn btn--ghost" disabled={trialLoading}>
              Отмена
            </button>
            <button
              onClick={() => { onBuy(); setShowUpgradeModal(true); }}
              className="btn btn--ghost"
              disabled={trialLoading}
              style={{ color: 'var(--ink-2)' }}
            >
              Купить Pro
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose} className="btn btn--ghost">Отмена</button>
          <button
            ref={proRef}
            className="btn btn--primary"
            onClick={() => { onBuy(); setShowUpgradeModal(true); }}
          >
            Перейти на Pro →
          </button>
        </div>
      )}
    </Dialog>
    {showUpgradeModal && (
      <UpgradeModal onClose={() => setShowUpgradeModal(false)} />
    )}
    </>
  );
}
