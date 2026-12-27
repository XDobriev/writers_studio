import { listOutboxItems, type OutboxItem } from './offlineStore';
import { isNavigatorOffline } from './useOnlineStatus';

/** Обычная отправка занимает секунду-две; дольше держать автора у кнопки незачем. */
const WAIT_MS = 10_000;
const CHECK_MS = 250;

/**
 * Ждёт, пока фоновая отправка (offlineSync) унесёт из очереди книги записи, без которых файл вышел бы неполным:
 * автор мог перейти к экспорту раньше, чем ушла последняя правка. Сам ничего не отправляет.
 * Возвращает то, что так и осталось: сети нет, сервер не отвечает или не принимает запись.
 */
export async function waitForOutbox(bookId: string, needed: (item: OutboxItem) => boolean): Promise<OutboxItem[]> {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const left = (await listOutboxItems(bookId)).filter(needed);
    if (left.length === 0 || isNavigatorOffline() || Date.now() >= deadline) return left;
    await new Promise((resolve) => { setTimeout(resolve, CHECK_MS); });
  }
}
