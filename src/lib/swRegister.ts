// Регистрация Service Worker.
// Уведомления об обновлении нет: с сетью страница и так грузится свежей (navigation — network first),
// а новый SW включается сам, когда закрыты все вкладки сайта. Вкладку никогда не перезагружаем.

export function registerServiceWorker(forceInTest = false): void {
  if (!import.meta.env.PROD && !forceInTest) return;
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  // Не мешаем headless-пререндеру и автоматическим тестам.
  if (navigator.webdriver && !forceInTest) return;

  const doRegister = () => {
    void navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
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
