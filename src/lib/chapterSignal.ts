// Открытую главу могли переписать не здесь. Другая вкладка сообщает о записи сама, другое
// устройство — нет, поэтому проверяем ещё и при возвращении на страницу.

const CHANNEL = 'avtorstudio-chapter-saved';
// Свою запись вкладка знает и так: перечитывать после каждого автосохранения незачем.
// Не crypto.randomUUID: его нет по http и в старом Safari, а вызов при загрузке модуля уронил бы приложение.
const TAB = Math.random().toString(36).slice(2);

/** Отдаёт открытому редактору новый текст главы; true — редактор его взял. */
export type ExternalTextListener = (chapterId: string, html: string) => boolean;
export type ExternalTextSource = (listener: ExternalTextListener) => () => void;

export function announceChapterSaved(chapterId: string): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ chapterId, from: TAB });
  channel.close();
}

export function watchChapter(chapterId: string, onMaybeChanged: () => void): () => void {
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  if (channel) {
    channel.onmessage = (event: MessageEvent<{ chapterId: string; from: string }>) => {
      if (event.data.chapterId === chapterId && event.data.from !== TAB) onMaybeChanged();
    };
  }
  const onReturn = () => {
    if (document.visibilityState === 'visible') onMaybeChanged();
  };
  window.addEventListener('focus', onReturn);
  document.addEventListener('visibilitychange', onReturn);
  return () => {
    channel?.close();
    window.removeEventListener('focus', onReturn);
    document.removeEventListener('visibilitychange', onReturn);
  };
}
