import { dismissInstall, promptInstall, useInstallWay } from '../lib/installPrompt';
import { Icon } from './Icon';

/** Предложение поставить Студию как приложение: внизу полки, до установки или до крестика. */
export function InstallCard() {
  const way = useInstallWay();
  if (!way) return null;

  const phone = way === 'ios' || /Android/.test(navigator.userAgent);

  return (
    <section className="install-card" aria-labelledby="install-card-title">
      <button type="button" className="install-card__close" onClick={dismissInstall} aria-label="Скрыть предложение установить приложение">
        <Icon name="close" size={16} />
      </button>
      <h2 id="install-card-title" className="install-card__title">Как приложение</h2>
      <p className="install-card__text">
        {phone
          ? 'Поставьте Студию на домашний экран: она откроется отдельно, без адресной строки.'
          : 'Установите Студию: она откроется отдельным окном, без вкладок и адресной строки.'}
      </p>
      {way === 'prompt' ? (
        <button type="button" className="btn btn--primary" onClick={() => void promptInstall()}>Установить</button>
      ) : (
        <ol className="install-card__steps">
          <li><Icon name="share" size={20} /> Нажмите «Поделиться» в браузере</li>
          <li><Icon name="plusbox" size={20} /> Выберите «На экран „Домой“»</li>
        </ol>
      )}
    </section>
  );
}
