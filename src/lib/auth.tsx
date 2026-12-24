import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { stopAmbientSound } from './ambientSound';
import {
  announceSignOut,
  clearOfflineStore,
  ensureOfflineStoreOwner,
  hasUnsavedInMemory,
  listOutboxItems,
  onSignOutElsewhere,
  otherTabsHaveUnsaved,
} from './offlineStore';
import { hasDrafts } from './chapterDrafts';
import { clearPendingHero } from './pendingHero';
import { clearPendingManuscript } from './pendingManuscript';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { TelegramAuthData } from '../../supabase/functions/_shared/telegramAuth';
import { isNavigatorOffline } from './useOnlineStatus';
import { invokeSocialAuth } from './socialAuth';
import { getSignupSource } from './signupSource';
import { PD_CONSENT_REVISION } from '../../supabase/functions/_shared/pdConsent';

const SUPABASE_ERRORS: Record<string, string> = {
  'Invalid login credentials': 'Неверная почта или пароль. Проверьте раскладку и регистр.',
  'Email not confirmed': 'Почта не подтверждена. Проверьте входящие письма.',
  'User already registered': 'Пользователь с этой почтой уже зарегистрирован.',
  'Password should be at least 6 characters.': 'Пароль должен содержать не менее 6 символов.',
  'Signup requires a valid password': 'Необходимо задать пароль.',
  'Email rate limit exceeded': 'Слишком много попыток. Повторите позже.',
  'For security purposes, you can only request this once every 60 seconds': 'По соображениям безопасности — не чаще одного запроса в 60 секунд.',
  'Unable to validate email address: invalid format': 'Неверный формат адреса электронной почты.',
  consent_required: 'Аккаунта ещё нет. Откройте «Регистрация», отметьте согласие и войдите этим же способом.',
  registration_closed: 'Регистрация временно закрыта.',
  'Auth session missing!': 'Сессия устарела. Запросите новую ссылку.',
  'New password should be different from the old password.': 'Новый пароль должен отличаться от текущего.',
};

export function translateAuthError(msg: string): string {
  return SUPABASE_ERRORS[msg] ?? msg;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  loading: boolean;
  // true пока getSession() не завершился — AuthGuard не должен редиректить до этого момента.
  initializing: boolean;
  // true когда сеть недоступна, но есть локально сохранённая сессия (даже с истёкшим JWT):
  // пускаем к локальной книге и откладываем синхронизацию до рефреша токена при возврате сети.
  isOfflineSession: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (email: string, password: string, marketingConsent: boolean) => Promise<{ error: string | null }>;
  signInWithTelegram: (data: TelegramAuthData) => Promise<{ error: string | null }>;
  signInWithVk: (accessToken: string, userId: number) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  /** Выход идёт (до секунды ждёт ответа других вкладок): кнопки «Выйти» показывают «занято». */
  signingOut: boolean;
  sessionExpired: boolean;
  clearSessionExpired: () => void;
  resetPasswordForEmail: (email: string) => Promise<{ error: string | null }>;
  updatePassword: (password: string) => Promise<{ error: string | null }>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);


function isNetworkAuthError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const status = (error as { status?: number }).status;
  if (status === 0) return true;
  const msg = String((error as { message?: string }).message ?? '').toLowerCase();
  return msg.includes('fetch') || msg.includes('network') || msg.includes('offline') || msg.includes('timeout');
}

// Ключ формируется ИДЕНТИЧНО supabase-js: createClient передаёт в GoTrueClient
// storageKey = `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`
// (см. @supabase/supabase-js SupabaseClient.ts). Дефолт 'supabase.auth.token' из auth-js
// читать нельзя — createClient его ВСЕГДА переопределяет, такого ключа в localStorage нет.
function sessionStorageKey(): string | null {
  const url = (import.meta.env.VITE_SUPABASE_URL ?? '') as string;
  return url ? `sb-${new URL(url).hostname.split('.')[0]}-auth-token` : null;
}

/** Идентификатор сеанса из access token (claim `session_id`): не меняется при обновлении токена. */
function sessionIdOf(accessToken: string | null | undefined): string | null {
  try {
    const payload = accessToken?.split('.')[1];
    if (!payload) return null;
    const id = (JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { session_id?: unknown }).session_id;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

function forgetStoredSession(): void {
  try {
    const key = sessionStorageKey();
    if (key) localStorage.removeItem(key);
  } catch { /* нет доступа к localStorage — сессии там и нет */ }
}

// Читаем сессию из localStorage синхронно — чтобы не блокировать первый рендер
// на медленных соединениях (Россия, VPN) и при холодном старте без интернета.
// session — валидная сессия (либо сохранённая сессия в офлайне, даже если JWT истёк).
// staleSession — любая сохранённая сессия с user (нужна, чтобы офлайн не выкинул на /login).
// hadToken — был ли вообще сохранённый токен (даже истёкший).
function readLocalSession(): {
  session: Session | null;
  staleSession: Session | null;
  hadToken: boolean;
  offlineFallback: boolean;
} {
  try {
    const key = sessionStorageKey();
    if (!key) return { session: null, staleSession: null, hadToken: false, offlineFallback: false };
    const raw = localStorage.getItem(key);
    if (!raw) return { session: null, staleSession: null, hadToken: false, offlineFallback: false };
    const data = JSON.parse(raw) as Record<string, unknown> | null;
    if (!data?.access_token) return { session: null, staleSession: null, hadToken: false, offlineFallback: false };
    const parsed = data as unknown as Session;
    const hasUser = Boolean(parsed.user?.id);
    // expires_at — unix секунды; истёкший токен в онлайне не отдаём (идёт рефреш),
    // но в офлайне пускаем к локально сохранённой книге.
    const exp = data.expires_at as number | undefined;
    const expired = Boolean(exp && exp < Math.floor(Date.now() / 1000));
    if (expired) {
      if (isNavigatorOffline() && hasUser) {
        return { session: parsed, staleSession: parsed, hadToken: true, offlineFallback: true };
      }
      return { session: null, staleSession: hasUser ? parsed : null, hadToken: true, offlineFallback: false };
    }
    return { session: parsed, staleSession: hasUser ? parsed : null, hadToken: true, offlineFallback: false };
  } catch {
    return { session: null, staleSession: null, hadToken: false, offlineFallback: false };
  }
}

async function finishSocialSignIn(token_hash: string): Promise<{ error: string | null }> {
  const { error } = await supabase.auth.verifyOtp({ token_hash, type: 'magiclink' });
  // Существующему аккаунту RPC ничего не меняет. Сбой учёта не должен мешать входу.
  const source = error ? null : getSignupSource();
  if (source) {
    void supabase.rpc('record_signup_source', { p_source: source }).then(({ error: sourceErr }) => {
      if (sourceErr) console.warn('[auth] signup source not saved:', sourceErr.message);
    });
  }
  return { error: error?.message ?? null };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [initial] = useState(() => {
    const init = readLocalSession();
    // Поднимаем барьер владельца до рендера детей: запросы списков должны увидеть
    // перенесённые из localStorage удаления и правки при немедленной перезагрузке (B-61).
    if (init.session?.user?.id) void ensureOfflineStoreOwner(init.session.user.id);
    return init;
  });
  const { session: localSession, staleSession, hadToken, offlineFallback } = initial;
  const [session, setSession] = useState<Session | null>(localSession);
  const [loading, setLoading] = useState(localSession === null);
  const [initializing, setInitializing] = useState(!offlineFallback);
  const [isOfflineSession, setIsOfflineSession] = useState(offlineFallback);
  const [sessionExpired, setSessionExpired] = useState(false);
  // Не null, пока спрашиваем про выход с неотправленным текстом.
  const [answerExit, setAnswerExit] = useState<((leave: boolean) => void) | null>(null);

  // Последняя известная сессия с user — опора для работы в офлайне при истёкшем JWT.
  const staleSessionRef = useRef<Session | null>(staleSession);
  const offlineSessionRef = useRef(offlineFallback);
  offlineSessionRef.current = isOfflineSession;
  const refreshingRef = useRef(false);

  // Различаем намеренный logout от истечения токена.
  // hadToken === true и для истёкшего токена — юзер был залогинен, рефреш в процессе.
  const hadSession = useRef(hadToken);
  const deliberateSignOut = useRef(false);
  // true пока getSession() не вернул окончательный результат.
  // onAuthStateChange может выстрелить INITIAL_SESSION(null) во время рефреша токена
  // раньше чем getSession завершится — без этого флага session обнуляется при loading=false,
  // что вызывает редирект на /login и визуальный "флэш" страницы авторизации.
  const getSessionPending = useRef(true);

  useEffect(() => {
    // Fallback-таймаут на случай медленного Supabase (throttled ISP, VPS /sb прокси).
    // В офлайне со staleSession ждать 15 с не нужно — сразу открываем локальную книгу.
    const fallback = setTimeout(() => {
      getSessionPending.current = false;
      if (isNavigatorOffline() && staleSessionRef.current && !deliberateSignOut.current) {
        setSession(staleSessionRef.current);
        setIsOfflineSession(true);
      }
      setInitializing(false);
      setLoading(false);
    }, isNavigatorOffline() && staleSessionRef.current ? 500 : hadToken ? 15_000 : 5_000);

    supabase.auth.getSession().then(({ data, error }) => {
      getSessionPending.current = false;
      clearTimeout(fallback);
      if (data.session) {
        hadSession.current = true;
        staleSessionRef.current = data.session;
        setSession(data.session);
        setIsOfflineSession(false);
        void ensureOfflineStoreOwner(data.session.user.id);
      } else if (
        (isNavigatorOffline() || isNetworkAuthError(error))
        && staleSessionRef.current
        && !deliberateSignOut.current
      ) {
        // Нет сети, а локальная сессия была — остаёмся в офлайн-режиме и не стираем кэш.
        hadSession.current = true;
        setSession(staleSessionRef.current);
        setIsOfflineSession(true);
      } else {
        setSession(null);
        setIsOfflineSession(false);
      }
      setInitializing(false);
      setLoading(false);
    }).catch(() => {
      getSessionPending.current = false;
      clearTimeout(fallback);
      if (staleSessionRef.current && !deliberateSignOut.current) {
        hadSession.current = true;
        setSession(staleSessionRef.current);
        setIsOfflineSession(true);
      }
      setInitializing(false);
      setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      // INITIAL_SESSION(null) может прийти раньше getSession() во время рефреша токена.
      // Игнорируем null-события до тех пор пока getSession() не дал окончательный ответ.
      if (getSessionPending.current && s === null) return;

      // В офлайне GoTrue может выбросить SIGNED_OUT при неудачном рефреше токена —
      // не выбрасываем пользователя из редактора, держим офлайн-сессию до возврата сети.
      if (s === null && isNavigatorOffline() && staleSessionRef.current && !deliberateSignOut.current) {
        setSession(staleSessionRef.current);
        setIsOfflineSession(true);
        return;
      }

      if (event === 'SIGNED_OUT' && hadSession.current && !deliberateSignOut.current) {
        setSessionExpired(true);
        setIsOfflineSession(false);
      }
      if (s) {
        hadSession.current = true;
        staleSessionRef.current = s;
        setSessionExpired(false);
        setIsOfflineSession(false);
        void ensureOfflineStoreOwner(s.user.id);
      }
      deliberateSignOut.current = false;
      setSession(s);
    });

    // Выход в другой вкладке: здесь тоже остановить очереди и стереть, не дожидаясь события supabase.
    const stopListening = onSignOutElsewhere((leftSessionId) => {
      // Сообщение могло дойти с опозданием: если в хранилище уже другой сеанс, выход был из прежнего (B-47).
      const storedSessionId = sessionIdOf(readLocalSession().staleSession?.access_token);
      if (leftSessionId && storedSessionId && storedSessionId !== leftSessionId) return;
      hadSession.current = false;
      staleSessionRef.current = null;
      stopAmbientSound();
      // Сначала стереть: размонтируясь, редактор иначе допишет свою очередь на устройство.
      void clearOfflineStore().then(() => {
        setIsOfflineSession(false);
        setSession(null);
      });
    });

    // При возврате сети (или фокусе окна после каптив-портала) обновляем токен.
    // Передаём refresh_token явно: если GoTrue успел очистить storage на SIGNED_OUT
    // во время долгого офлайна, рефреш без аргументов упал бы с AuthSessionMissingError.
    const tryRefreshOfflineSession = () => {
      if (!offlineSessionRef.current || deliberateSignOut.current || isNavigatorOffline() || refreshingRef.current) return;
      refreshingRef.current = true;
      const rt = staleSessionRef.current?.refresh_token;
      const call = rt
        ? supabase.auth.refreshSession({ refresh_token: rt })
        : supabase.auth.refreshSession();
      void call.then(({ data, error }) => {
        if (data.session) {
          staleSessionRef.current = data.session;
          setSession(data.session);
          setIsOfflineSession(false);
          setSessionExpired(false);
        } else if (error && !isNetworkAuthError(error) && !isNavigatorOffline()) {
          // Сервер явно отклонил refresh_token — просим войти повторно, не стирая локальные черновики.
          setIsOfflineSession(false);
          setSession(null);
          setSessionExpired(true);
        }
      }).catch(() => {
        /* сеть ещё нестабильна — повторим при следующем online / focus */
      }).finally(() => {
        refreshingRef.current = false;
      });
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') tryRefreshOfflineSession();
    };
    window.addEventListener('online', tryRefreshOfflineSession);
    window.addEventListener('focus', tryRefreshOfflineSession);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      clearTimeout(fallback);
      window.removeEventListener('online', tryRefreshOfflineSession);
      window.removeEventListener('focus', tryRefreshOfflineSession);
      document.removeEventListener('visibilitychange', onVisibility);
      sub.subscription.unsubscribe();
      stopListening();
    };
    // hadToken читается из localStorage один раз при монтировании — эффект mount-once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const signIn: AuthContextValue['signIn'] = async (email, password) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error?.message ?? null };
  };

  const signUp: AuthContextValue['signUp'] = async (email, password, marketingConsent) => {
    // Триггер handle_new_user_profile переносит оба согласия и источник в profiles. Кнопка без галочки неактивна.
    const source = getSignupSource();
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { marketing_consent: marketingConsent, pd_consent_revision: PD_CONSENT_REVISION, ...(source && { signup_source: source }) } },
    });
    return { error: error?.message ?? null };
  };

  // Мемоизированы: useTelegramAuth/useVkAuth держат их в deps эффекта, монтирующего
  // SDK-виджет. Нестабильная идентичность → эффект перезапускается на каждый рендер
  // AuthProvider (в т.ч. на SIGNED_IN, вызванном самим логином) → повторный монтаж
  // виджета и риск двойного входа.
  const signInWithTelegram = useCallback<AuthContextValue['signInWithTelegram']>(async (data) => {
    const { tokenHash: token_hash, error } = await invokeSocialAuth('telegram-auth', data);
    if (error || !token_hash) return { error };
    return finishSocialSignIn(token_hash);
  }, []);

  const signInWithVk = useCallback<AuthContextValue['signInWithVk']>(async (accessToken, userId) => {
    const { tokenHash: token_hash, error } = await invokeSocialAuth('vk-auth', { access_token: accessToken, user_id: userId });
    if (error || !token_hash) return { error };
    return finishSocialSignIn(token_hash);
  }, []);

  const [signingOut, setSigningOut] = useState(false);
  const signOutRun = useRef<Promise<void> | null>(null);

  const runSignOut = async () => {
    const leavingSessionId = sessionIdOf((session ?? staleSessionRef.current)?.access_token);
    // Выход стирает локальные черновики и очередь (общее устройство): неотправленное пропадёт навсегда.
    if (hasUnsavedInMemory() || hasDrafts() || (await listOutboxItems()).length > 0 || await otherTabsHaveUnsaved()) {
      const leave = await new Promise<boolean>((resolve) => setAnswerExit(() => resolve));
      setAnswerExit(null);
      if (!leave) return;
    }
    // С просроченным токеном supabase-js без связи долго пробует его обновить, а потом возвращает
    // ошибку и оставляет сессию. Выясняем это до стирания: прерванный выход тогда ничего не теряет.
    // Флаг — тоже заранее: на отозванный токен getSession сам пришлёт SIGNED_OUT.
    deliberateSignOut.current = true;
    const reachable = !isNavigatorOffline() && !(await supabase.auth.getSession()).error;
    // Повторно: событие обновления токена флаг сбрасывает.
    deliberateSignOut.current = true;
    staleSessionRef.current = null;
    setIsOfflineSession(false);
    stopAmbientSound();
    announceSignOut(leavingSessionId);
    // Без связи сервер сессию всё равно не отзовёт, убираем её с устройства сами.
    if (!reachable) forgetStoredSession();
    await clearOfflineStore();
    try {
      // local — только этот браузер. По умолчанию (global) «Выйти» отзывало сеансы везде, и другой
      // браузер через час, когда кончался токен, показывал «Сессия завершена».
      await supabase.auth.signOut({ scope: 'local' });
    } finally {
      // При ошибке supabase-js мог не удалить сессию и не прислать SIGNED_OUT.
      forgetStoredSession();
      setSession(null);
      // Повторная очистка после signOut закрывает зазор с возможной отложенной записью кэша.
      await clearOfflineStore();
      await clearPendingManuscript();
      await clearPendingHero();
      // Сбрасываем флаг здесь на случай если onAuthStateChange пропустил SIGNED_OUT
      // через ранний return (getSessionPending.current === true во время логаута).
      deliberateSignOut.current = false;
    }
  };

  // Двойной клик по «Выйти» — один выход, а не два.
  const signOut = () => {
    if (!signOutRun.current) {
      setSigningOut(true);
      signOutRun.current = runSignOut().finally(() => {
        signOutRun.current = null;
        setSigningOut(false);
      });
    }
    return signOutRun.current;
  };

  const clearSessionExpired = () => setSessionExpired(false);

  const resetPasswordForEmail: AuthContextValue['resetPasswordForEmail'] = async (email) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    return { error: error?.message ?? null };
  };

  const updatePassword: AuthContextValue['updatePassword'] = async (password) => {
    const { error } = await supabase.auth.updateUser({ password });
    return { error: error?.message ?? null };
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        loading,
        initializing,
        isOfflineSession,
        signIn,
        signUp,
        signInWithTelegram,
        signInWithVk,
        signOut,
        signingOut,
        sessionExpired,
        clearSessionExpired,
        resetPasswordForEmail,
        updatePassword,
      }}
    >
      {children}
      <ConfirmDialog
        open={answerExit !== null}
        message="На этом устройстве есть изменения, которые ещё не сохранены на сервере. Если выйти сейчас, они удалятся."
        confirmLabel="Выйти и удалить"
        onConfirm={() => answerExit?.(true)}
        onCancel={() => answerExit?.(false)}
      />
    </AuthContext.Provider>
  );
}

/** Офлайн-сессия без обязательного провайдера: вне `AuthProvider` (тесты, изолированные виджеты) — `false`. */
export function useIsOfflineSession(): boolean {
  return useContext(AuthContext)?.isOfflineSession ?? false;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
