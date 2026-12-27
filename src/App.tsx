import { useEffect, useLayoutEffect, useState, lazy, Suspense, type ReactNode } from 'react';
import { releasePrerender } from './lib/prerendered';
import { BrowserRouter, Routes, Route, useLocation, useParams, Navigate } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { createIndexedDbQueryPersister } from './lib/queryPersister';
import { revalidateRestoredCounts, shouldDehydrateAppQuery } from './lib/queries';
import { AuthProvider, useAuth } from './lib/auth';
import { AuthQuerySync } from './components/AuthQuerySync';
import { AuthGuard } from './components/AuthGuard';
import { AutoTrial } from './components/AutoTrial';
import { PageMotion } from './components/PageMotion';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineBanner } from './components/OfflineBanner';
import { LostTextNotice } from './components/LostTextNotice';
import { CoauthorCopyNotice } from './components/CoauthorCopyNotice';
import BookSearchHost from './components/BookSearchHost';
import { CookieBanner } from './components/CookieBanner';
import { GlobalSaveHandler } from './components/GlobalSaveHandler';
import { useGlobalOfflineSync } from './lib/offlineSync';
import { useFeatureFlag } from './lib/useFeatureFlag';
import { trackPageView } from './lib/analytics';
import { useScrollToTop } from './lib/useScrollToTop';

function MaintenancePage() {
  // Иначе слой с пререндером остался бы поверх сообщения.
  useLayoutEffect(() => { releasePrerender(); }, []);
  return (
    <div style={{ height: '100dvh', display: 'grid', placeItems: 'center', textAlign: 'center', gap: 12, padding: 24 }}>
      <div>
        <div style={{ font: '600 var(--fs-title) var(--font-ui)', color: 'var(--ink)', marginBottom: 8 }}>Технические работы</div>
        <div style={{ font: '400 var(--fs-md) var(--font-ui)', color: 'var(--ink-3)', maxWidth: 320 }}>
          Авторская студия временно недоступна. Заходите чуть позже — скоро всё будет готово.
        </div>
      </div>
    </div>
  );
}

// Все страницы — lazy: браузер скачает чанк только при переходе на маршрут
const Auth          = lazy(() => import('./pages/Auth'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const ConfirmEmail = lazy(() => import('./pages/ConfirmEmail'));
const Unsubscribe = lazy(() => import('./pages/Unsubscribe'));
const Invite = lazy(() => import('./pages/Invite'));
const Landing    = lazy(() => import('./pages/Landing'));
const Demo       = lazy(() => import('./pages/Demo'));
const Home       = lazy(() => import('./pages/Home'));
const Dashboard  = lazy(() => import('./pages/Dashboard'));
const Editor     = lazy(() => import('./pages/Editor'));
const Outline    = lazy(() => import('./pages/Outline'));
const Corkboard  = lazy(() => import('./pages/Corkboard'));
const MapScreen  = lazy(() => import('./pages/Map'));
const Timeline   = lazy(() => import('./pages/Timeline'));
const Encyclopedia = lazy(() => import('./pages/Encyclopedia'));
const Characters = lazy(() => import('./pages/Characters'));
const FoundHeroes = lazy(() => import('./pages/FoundHeroes'));
const Export     = lazy(() => import('./pages/Export'));
const Notes      = lazy(() => import('./pages/Notes'));
const Admin           = lazy(() => import('./pages/Admin'));
const AdminUserDetail = lazy(() => import('./pages/AdminUserDetail'));
const Privacy    = lazy(() => import('./pages/Privacy'));
const Consent    = lazy(() => import('./pages/Consent'));
const Terms      = lazy(() => import('./pages/Terms'));
const Changelog  = lazy(() => import('./pages/Changelog'));
const Roadmap  = lazy(() => import('./pages/Roadmap'));
const Offer      = lazy(() => import('./pages/Offer'));
const Help = lazy(() => import('./pages/Help'));
const ImportDocxPage = lazy(() => import('./pages/ImportDocxPage'));
const AuthorSheetPage = lazy(() => import('./pages/AuthorSheetPage'));
const DocxToFb2Page = lazy(() => import('./pages/DocxToFb2Page'));
const CharacterSheetPage = lazy(() => import('./pages/CharacterSheetPage'));
const NameGeneratorPage = lazy(() => import('./pages/NameGeneratorPage'));
const WritingAppsPage = lazy(() => import('./pages/WritingAppsPage'));
const CharacterLinksPage = lazy(() => import('./pages/CharacterLinksPage'));
const ShareBook  = lazy(() => import('./pages/ShareBook'));
const Dictionary     = lazy(() => import('./pages/Dictionary'));
const Profile        = lazy(() => import('./pages/Profile'));
const NotFound       = lazy(() => import('./pages/NotFound'));
const PaymentSuccess = lazy(() => import('./pages/PaymentSuccess'));

function PageFallback() {
  return (
    <div style={{ height: '100dvh', display: 'grid', placeItems: 'center' }}>
      <span style={{ color: 'var(--ink-3)', fontSize: '0.875rem' }}>Загрузка…</span>
    </div>
  );
}

// Приватное содержимое (рукописи, персонажи, заметки, админка) не попадает в запись
// Вебвизора: ym-hide-content скрывает текст, ym-disable-keys — нажатия клавиш.
// display: contents — обёртка не влияет на раскладку. См. src/lib/analytics.ts.
function AnalyticsPrivate({ children }: { children: ReactNode }) {
  return <div className="ym-hide-content ym-disable-keys analytics-private">{children}</div>;
}

function Guard({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <AuthGuard><ErrorBoundary key={pathname}><AnalyticsPrivate>{children}</AnalyticsPrivate></ErrorBoundary></AuthGuard>;
}

/** Адреса убранных страниц «Фокус» и «Сплит»: закладки и история ведут в редактор с той же главой. */
export function ToEditor() {
  const { id } = useParams();
  const { search } = useLocation();
  // «Сплит» называл главу `left`, редактор читает `chapter`.
  const left = new URLSearchParams(search).get('left');
  return <Navigate to={`/books/${id}/editor${left ? `?chapter=${encodeURIComponent(left)}` : search}`} replace />;
}

// Не рендерим маршруты пока auth не определён (нет session из localStorage И getSession ещё не вернул ответ).
// Это предотвращает краткий флэш лендинга при обновлении страниц авторизованных разделов.
function AppContent() {
  const { initializing, session } = useAuth();
  const { pathname } = useLocation();
  const { enabled: maintenance } = useFeatureFlag('maintenance_mode', false);

  if (initializing && !session) return <PageFallback />;
  if (maintenance && !pathname.startsWith('/admin')) return <MaintenancePage />;
  return (
    <ErrorBoundary>
      <Suspense fallback={<PageFallback />}>
        <AnimatedRoutes />
      </Suspense>
    </ErrorBoundary>
  );
}

function AnimatedRoutes() {
  const { pathname } = useLocation();
  useEffect(() => { trackPageView(); }, [pathname]);
  useScrollToTop();
  return (
    <Routes key={pathname}>
      <Route path="/" element={<PageMotion><Landing /></PageMotion>} />
      <Route path="/demo" element={<PageMotion><Demo /></PageMotion>} />
      <Route path="/login" element={<PageMotion><Auth /></PageMotion>} />
      <Route path="/reset-password" element={<PageMotion><ResetPassword /></PageMotion>} />

      <Route path="/books" element={<PageMotion><Guard><Home /></Guard></PageMotion>} />
      <Route path="/books/:id" element={<PageMotion><Guard><Dashboard /></Guard></PageMotion>} />
      <Route path="/books/:id/editor" element={<PageMotion><Guard><Editor /></Guard></PageMotion>} />
      <Route path="/books/:id/outline" element={<PageMotion><Guard><Outline /></Guard></PageMotion>} />
      <Route path="/books/:id/corkboard" element={<PageMotion><Guard><Corkboard /></Guard></PageMotion>} />
      <Route path="/books/:id/map" element={<PageMotion><Guard><MapScreen /></Guard></PageMotion>} />
      <Route path="/books/:id/timeline" element={<PageMotion><Guard><Timeline /></Guard></PageMotion>} />
      <Route path="/books/:id/encyclopedia" element={<PageMotion><Guard><Encyclopedia /></Guard></PageMotion>} />
      <Route path="/books/:id/characters" element={<PageMotion><Guard><Characters /></Guard></PageMotion>} />
      <Route path="/books/:id/found-heroes" element={<PageMotion><Guard><FoundHeroes /></Guard></PageMotion>} />
      <Route path="/books/:id/focus" element={<ToEditor />} />
      <Route path="/books/:id/split" element={<ToEditor />} />
      <Route path="/books/:id/notes" element={<PageMotion><Guard><Notes /></Guard></PageMotion>} />
      <Route path="/books/:id/export" element={<PageMotion><Guard><Export /></Guard></PageMotion>} />

      <Route path="/confirm-email" element={<PageMotion><AnalyticsPrivate><ConfirmEmail /></AnalyticsPrivate></PageMotion>} />
      <Route path="/unsubscribe" element={<PageMotion><AnalyticsPrivate><Unsubscribe /></AnalyticsPrivate></PageMotion>} />
      <Route path="/share/:token" element={<PageMotion><AnalyticsPrivate><ShareBook /></AnalyticsPrivate></PageMotion>} />
      <Route path="/invite/:token" element={<PageMotion><Guard><Invite /></Guard></PageMotion>} />
      <Route path="/admin" element={<PageMotion><Guard><Admin /></Guard></PageMotion>} />
      <Route path="/admin/users/:userId" element={<PageMotion><Guard><AdminUserDetail /></Guard></PageMotion>} />
      <Route path="/privacy" element={<PageMotion><Privacy /></PageMotion>} />
      <Route path="/consent" element={<PageMotion><Consent /></PageMotion>} />
      <Route path="/terms" element={<PageMotion><Terms /></PageMotion>} />
      <Route path="/changelog" element={<PageMotion><Changelog /></PageMotion>} />
      <Route path="/roadmap" element={<PageMotion><Roadmap /></PageMotion>} />
      <Route path="/help" element={<PageMotion><Help /></PageMotion>} />
      <Route path="/offer" element={<PageMotion><Offer /></PageMotion>} />
      <Route path="/import-docx" element={<PageMotion><ImportDocxPage /></PageMotion>} />
      <Route path="/docx-v-fb2" element={<PageMotion><DocxToFb2Page /></PageMotion>} />
      <Route path="/avtorskiy-list" element={<PageMotion><AuthorSheetPage /></PageMotion>} />
      <Route path="/anketa-personazha" element={<PageMotion><CharacterSheetPage /></PageMotion>} />
      <Route path="/generator-imen" element={<PageMotion><NameGeneratorPage /></PageMotion>} />
      <Route path="/programmy-dlya-pisateley" element={<PageMotion><WritingAppsPage /></PageMotion>} />
      <Route path="/svyazi-personazhey" element={<PageMotion><CharacterLinksPage /></PageMotion>} />
      <Route path="/payment-success" element={<PageMotion><Guard><PaymentSuccess /></Guard></PageMotion>} />
      <Route path="/dictionary" element={<PageMotion><Guard><Dictionary /></Guard></PageMotion>} />
      <Route path="/profile" element={<PageMotion><Guard><Profile /></Guard></PageMotion>} />
      <Route path="*" element={<PageMotion><NotFound /></PageMotion>} />
    </Routes>
  );
}

function GlobalOfflineSync() {
  useGlobalOfflineSync();
  return null;
}

const OFFLINE_CACHE_MAX_AGE = 7 * 24 * 60 * 60_000;
const persister = createIndexedDbQueryPersister();

export default function App() {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        gcTime: OFFLINE_CACHE_MAX_AGE,
        retry: (count, error) => {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
          const code = (error as { code?: string })?.code;
          if (code === 'PGRST301' || code === 'PGRST116' || code === 'NOT_FOUND') return false;
          const status = (error as { status?: number })?.status;
          if (status === 401 || status === 406) return false;
          return count < 2;
        },
      },
    },
  }));
  return (
    <PersistQueryClientProvider
      client={queryClient}
      onSuccess={() => { void revalidateRestoredCounts(queryClient); }}
      persistOptions={{
          persister,
          maxAge: OFFLINE_CACHE_MAX_AGE,
          dehydrateOptions: {
            // Свой фильтр заменяет дефолтный — без defaultShouldDehydrateQuery (только success) в localStorage
            // попадали запросы в полёте с полем promise; после JSON оно {}, и восстановление падало
            // на `promise.then is not a function`, выбрасывая весь кэш.
            shouldDehydrateQuery: shouldDehydrateAppQuery,
          },
        }}
    >
    <AuthProvider>
      <BrowserRouter>
        <AuthQuerySync />
        <GlobalOfflineSync />
        <OfflineBanner />
        <LostTextNotice />
        <CoauthorCopyNotice />
        <CookieBanner />
        <GlobalSaveHandler />
        <BookSearchHost />
        <AutoTrial />
        <AppContent />
      </BrowserRouter>
    </AuthProvider>
    </PersistQueryClientProvider>
  );
}
