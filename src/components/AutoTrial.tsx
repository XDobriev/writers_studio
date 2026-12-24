// Включает 7 дней Pro, когда в своей книге набралось 500 слов или импортирована рукопись. Сам ничего не рисует:
// поверх рукописи сообщать нельзя, о пробе говорит TrialNotice на полке и в обзоре книги.
import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMatch } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { startAutoTrial } from '../lib/profiles';
import { applyTrial, canAutoStartTrial, startsAutoTrial } from '../lib/proTrial';
import { QUERY_KEYS, useBook, useBooks, useProfile } from '../lib/queries';
import { useOnlineStatus } from '../lib/useOnlineStatus';

export function AutoTrial() {
  const { user, isOfflineSession } = useAuth();
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const onShelf = useMatch('/books') !== null;
  const bookId = useMatch('/books/:id/:section?')?.params.id;
  const busy = useRef(false);

  const userId = online && !isOfflineSession && (onShelf || bookId) ? user?.id : undefined;
  const { data: profile } = useProfile(userId);
  const waiting = userId !== undefined && canAutoStartTrial(profile);
  const { data: books } = useBooks(waiting && onShelf ? userId : undefined);
  const { data: book } = useBook(waiting ? bookId : undefined);

  const ready = waiting ? (onShelf ? books ?? [] : book ? [book] : []).find((b) => startsAutoTrial(b, userId)) : undefined;
  const readyId = ready?.id;
  const words = ready?.words;

  // Число слов в зависимостях: кэш опережает базу, и на первый вопрос сервер может ответить «ещё нет».
  useEffect(() => {
    if (!userId || !readyId || busy.current) return;
    busy.current = true;
    startAutoTrial()
      .then((trial) => {
        if (trial) applyTrial(queryClient, userId, trial);
        // Проба могла включиться на другом устройстве: перечитываем профиль.
        else void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile(userId) });
      })
      .catch(() => { /* спросим снова после следующей правки или захода */ })
      .finally(() => { busy.current = false; });
  }, [userId, readyId, words, onShelf, queryClient]);

  return null;
}
