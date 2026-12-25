import '@fontsource/ibm-plex-sans/cyrillic-300.css';
import '@fontsource/ibm-plex-sans/cyrillic-400.css';
import '@fontsource/ibm-plex-sans/cyrillic-500.css';
import '@fontsource/ibm-plex-sans/cyrillic-600.css';
import '@fontsource/ibm-plex-sans/latin-300.css';
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-mono/cyrillic-400.css';
import '@fontsource/ibm-plex-mono/cyrillic-500.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource/lora/cyrillic-400.css';
import '@fontsource/lora/cyrillic-400-italic.css';
import '@fontsource/pt-serif/cyrillic-400.css';
import '@fontsource/pt-serif/cyrillic-400-italic.css';
import '@fontsource/spectral/cyrillic-400.css';
import '@fontsource/spectral/cyrillic-400-italic.css';
import '@fontsource/cascadia-mono/cyrillic-400.css';
import '@fontsource/cascadia-mono/cyrillic-400-italic.css';
import '@fontsource/cascadia-mono/cyrillic-600.css';
import '@fontsource/cascadia-mono/cyrillic-600-italic.css';
import '@fontsource/cascadia-mono/latin-400.css';
import '@fontsource/cascadia-mono/latin-400-italic.css';
import '@fontsource/cascadia-mono/latin-600.css';
import '@fontsource/cascadia-mono/latin-600-italic.css';
import '@fontsource-variable/source-serif-4/wght.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'framer-motion';

import { startMonitoring } from './lib/monitoring';
import { listenForPreloadError } from './lib/chunkReload';
import { getConsent, initAnalyticsIfConsented } from './lib/analytics';
import { captureSignupSource } from './lib/signupSource';
import { captureTelegramCallback } from './lib/telegramCallback';
import { registerServiceWorker } from './lib/swRegister';
import { listenForInstallPrompt } from './lib/installPrompt';
import { settlePrerender } from './lib/prerendered';
import { dropExpiredHero } from './lib/pendingHero';
import { dropExpiredManuscript } from './lib/pendingManuscript';
import { keepSelectPickerKeys } from './lib/selectPickerKeys';

// Первым из слушателей window: клавиши из открытого списка не должны доходить до остальных.
keepSelectPickerKeys();
captureTelegramCallback();
startMonitoring();
registerServiceWorker();
listenForInstallPrompt();

// Обычно это вкладка, открытая до деплоя. Ошибка идёт дальше, до ErrorBoundary.
listenForPreloadError();

initAnalyticsIfConsented();
if (getConsent() !== 'rejected') captureSignupSource(getConsent() === 'accepted');

import App from './App';
import './styles/design-system.css';
import { applyTheme, getStoredTheme, markWindows } from './lib/theme';
import { applyEditorFont, getStoredEditorFont } from './lib/editorFont';

// Применяем до рендера, чтобы не было мигания темы и шрифта
applyTheme(getStoredTheme());
applyEditorFont(getStoredEditorFont());
markWindows();

const rootEl = document.getElementById('root')!;
// Анти-флэш: index.html помечает <html class="prerender-stale">, когда предотрисованный
// лендинг из SPA-fallback не относится к текущему роуту (см. комментарий в index.html).
// settlePrerender чистит устаревшую разметку и снимает класс — #root становится виден уже под React;
// если пререндер на месте, он остаётся, а первая страница не гаснет до нуля (src/lib/prerendered.ts).
// JSON-LD страниц (useJsonLd) запечён пререндером в HTML; index.html лендинга отдаётся
// SPA-fallback-ом для всех роутов, поэтому его FAQPage оказался бы на /offer, /books и т.д.
// Убираем запечённые скрипты — каждая страница вставит свой заново при монтировании.
document.querySelectorAll('script[data-jsonld]').forEach((el) => el.remove());
settlePrerender(rootEl, document.documentElement);

createRoot(rootEl).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </StrictMode>,
);

// Рукопись из калькулятора и герой из анкеты ждут входа в этом браузере ограниченный срок. Человек мог
// не вернуться ни на полку, ни на ту страницу, поэтому срок проверяется при любом открытии сайта.
void dropExpiredManuscript();
void dropExpiredHero();
