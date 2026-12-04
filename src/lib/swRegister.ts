// Регистрация Service Worker и мягкое уведомление об обновлении приложения.
// Никогда не перезагружает вкладку при первой установке или во время набора текста —
// перезагрузка происходит только после явного клика пользователя (applySwUpdate).

const SW_UPDATE_EVENT = 'as-sw-update-available';

let waitingWorker: ServiceWorker | null = null;
let updateRequested = false;
let reloading = false;

function emitUpdateAvailable(worker: ServiceWorker): void {
  waitingWorker = worker;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SW_UPDATE_EVENT));
  }
}

export function hasPendingSwUpdate(): boolean {
  return waitingWorker !== null;
}

export function onSwUpdateAvailable(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(SW_UPDATE_EVENT, cb);
  return () => window.removeEventListener(SW_UPDATE_EVENT, cb);
}

export function applySwUpdate(): void {
  updateRequested = true;
  if (!waitingWorker) {
    window.location.reload();
    return;
  }
  waitingWorker.postMessage({ type: 'SKIP_WAITING' });
}

export function registerServiceWorker(forceInTest = false): void {
  if (!import.meta.env.PROD && !forceInTest) return;
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  // Не мешаем headless-пререндеру и автоматическим тестам.
  if (navigator.webdriver && !forceInTest) return;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // Первая установка SW вызывает clients.claim() -> controllerchange.
    // Перезагружаем страницу ТОЛЬКО если пользователь сам нажал «Обновить».
    if (!updateRequested || reloading) return;
    reloading = true;
    window.location.reload();
  });

  const doRegister = () => {
    void navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) {
          emitUpdateAvailable(reg.waiting);
        }

        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              emitUpdateAvailable(installing);
            }
          });
        });

        window.addEventListener('online', () => {
          void reg.update().catch(() => {});
        });
      })
      .catch(() => {
        // Ошибка регистрации SW не критична — приложение продолжает работать в онлайне.
      });
  };

  if (document.readyState === 'complete') {
    doRegister();
  } else {
    window.addEventListener('load', doRegister, { once: true });
  }
}
