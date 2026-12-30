import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { useProfile, QUERY_KEYS } from '../lib/queries';
import { useUserDisplay } from '../lib/useUserDisplay';
import { updateProfile, uploadAvatar, deleteAvatar, isTrialActive, type Profile } from '../lib/profiles';
import { useErrorState } from '../lib/useErrorState';
import { ErrorBanner } from '../components/ErrorBanner';
import { SectionEmptyState } from '../components/SectionEmptyState';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Icon } from '../components/Icon';
import { UpgradeModal } from '../components/UpgradeModal';
import { toUserMessage } from '../lib/errors';
import { isTouchScreen } from '../lib/newChapterFocus';
import { useFocusIfLost, useHoldFocusWhileDisabled } from '../lib/useModalFocus';

const PLAN_LABEL: Record<string, string> = {
  free: 'Free',
  pro: 'Pro',
  lifetime: 'Lifetime',
};

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export default function ProfilePage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data: profile, isError: loadFailed, error: loadError, refetch } = useProfile(user?.id);
  const { displayName, initials, avatarUrl, plan, planLoaded } = useUserDisplay();
  const queryClient = useQueryClient();
  const { error, setError, clearError } = useErrorState();

  const [nameInput, setNameInput] = useState<string>('');
  const [savedFlash, setSavedFlash] = useState(false);
  const [imgError, setImgError] = useState(false);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [askAvatarDelete, setAskAvatarDelete] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const profileLoaded = profile !== undefined;
  const savedDisplayName = profile?.display_name;
  const pageRef = useRef<HTMLDivElement>(null);
  useHoldFocusWhileDisabled(profileLoaded, pageRef);

  useEffect(() => {
    if (profileLoaded) {
      setNameInput(savedDisplayName ?? '');
    }
  }, [profileLoaded, savedDisplayName]);

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl]);

  const isDirty = nameInput.trim() !== (profile?.display_name ?? '').trim();

  const photoRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const retried = useRef(false);

  // offlineFirst: иначе без сети сохранение молча ждёт её, а поле заблокировано.
  const nameMutation = useMutation({
    networkMode: 'offlineFirst',
    mutationFn: (displayNameValue: string | null) =>
      updateProfile(user!.id, { display_name: displayNameValue }),
    onSuccess: (_data, displayNameValue) => {
      if (!user) return;
      queryClient.setQueryData<Profile | null>(QUERY_KEYS.profile(user.id), (prev) =>
        prev ? { ...prev, display_name: displayNameValue } : prev,
      );
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile(user.id) });
      setSavedFlash(true);
    },
    onError: (err: unknown) => {
      setError(toUserMessage(err, 'Не удалось сохранить имя. Попробуйте ещё раз.'));
    },
  });

  // Кнопки, которых после удачи уже не нажать: «Удалить аватар» исчезает, «Сохранить» остаётся отключённой, «Повторить»
  // уходит вместе с сообщением. На сенсорном экране фокус в поле открыл бы клавиатуру.
  const nameField = () => (isTouchScreen() ? null : nameRef.current);
  useFocusIfLost(!!profile?.avatar_url, () => photoRef.current);
  useFocusIfLost(savedFlash && !nameMutation.isPending, nameField);
  useFocusIfLost(profileLoaded, () => (retried.current ? nameField() : null));

  const avatarMutation = useMutation({
    networkMode: 'offlineFirst',
    mutationFn: (file: File) => uploadAvatar(user!.id, file, profile?.avatar_url),
    onSuccess: (publicUrl) => {
      if (!user) return;
      queryClient.setQueryData<Profile | null>(QUERY_KEYS.profile(user.id), (prev) =>
        prev ? { ...prev, avatar_url: publicUrl } : prev,
      );
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile(user.id) });
    },
    onError: (err: unknown) => {
      setError(toUserMessage(err, 'Не удалось загрузить аватар. Попробуйте ещё раз.'));
    },
  });

  /** Сбой бросает: его показывает окно подтверждения. Не useMutation: без сети она ждёт, и окно бы зависло. */
  const onAvatarDeleteConfirmed = async () => {
    // Аватара уже нет, если его убрали на другом устройстве: удалять нечего, только закрыть вопрос.
    if (user && profile?.avatar_url) {
      await deleteAvatar(user.id, profile.avatar_url);
      queryClient.setQueryData<Profile | null>(QUERY_KEYS.profile(user.id), (prev) =>
        prev ? { ...prev, avatar_url: null } : prev,
      );
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile(user.id) });
    }
    setAskAvatarDelete(false);
  };

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Только изображения');
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setError('Файл слишком большой (макс. 2 МБ)');
      return;
    }
    clearError();
    avatarMutation.mutate(file);
  }

  function handleSaveName(e?: React.FormEvent) {
    e?.preventDefault();
    if (!isDirty || nameMutation.isPending || !user) return;
    clearError();
    const trimmed = nameInput.trim() || null;
    nameMutation.mutate(trimmed);
  }

  const validInitials = initials && initials !== '?' ? initials : null;
  const fallback = validInitials || (displayName?.trim() ? displayName.trim()[0]?.toUpperCase() : null);
  // До загрузки профиля менять нечего: набранное имя стёрлось бы пришедшим, а адрес старого фото
  // ещё неизвестен, и файл остался бы в хранилище навсегда.
  const avatarBusy = !profileLoaded || avatarMutation.isPending;
  const trialLabel = isTrialActive(profile) && profile?.trial_ends_at
    ? `Пробный Pro до ${new Date(profile.trial_ends_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}`
    : null;

  const isTelegram = user?.user_metadata?.provider === 'telegram';
  const isVk = user?.user_metadata?.provider === 'vk';
  const accountLabel = isTelegram ? 'Telegram' : isVk ? 'ВКонтакте' : 'Email';
  const accountDisplay = isTelegram
    ? (user?.user_metadata?.telegram_username
      ? `@${user.user_metadata.telegram_username}`
      : `Telegram ID: ${user?.user_metadata?.telegram_id ?? ''}`)
    : isVk
      ? `VK ID: ${user?.user_metadata?.vk_id ?? ''}`
      : (user?.email ?? '—');

  const top = (
    <div className="profile-top">
      <button
        type="button"
        className="profile-back"
        onClick={() => ((window.history.state?.idx ?? 0) > 0 ? navigate(-1) : navigate('/books'))}
      >
        <Icon name="arrows" size={14} />
        Назад
      </button>
      <h1 className="profile-title">Профиль</h1>
    </div>
  );

  if (!profileLoaded && loadFailed) {
    return (
      <div className="as profile-page">
        <div className="profile-wrap">
          {top}
          <SectionEmptyState title="Профиль не загрузился." description={`Имя, фото и тариф на месте. ${toUserMessage(loadError, 'Сервер не ответил. Попробуйте ещё раз.')}`}>
            <button type="button" className="btn btn--primary" onClick={() => { retried.current = true; void refetch(); }}>Повторить</button>
          </SectionEmptyState>
        </div>
      </div>
    );
  }

  return (
    <div className="as profile-page">
      <div ref={pageRef} className="profile-wrap">
        {top}

        {error && (
          <ErrorBanner message={error} onDismiss={clearError} style={{ marginBottom: 20 }} />
        )}

        <div className="profile-header">
          <button
            type="button"
            className="avatar-upload-zone"
            onClick={() => fileInputRef.current?.click()}
            title="Нажмите, чтобы загрузить аватар"
            aria-label="Загрузить аватар"
            disabled={avatarBusy}
          >
            <div className="sb-avatar">
              {avatarUrl && !imgError ? (
                <img
                  src={avatarUrl}
                  alt={displayName || 'Аватар'}
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                />
              ) : fallback ? (
                fallback
              ) : (
                <Icon name="user" size={20} />
              )}
            </div>
            <div className={'avatar-upload-overlay' + (avatarMutation.isPending ? ' avatar-upload-overlay--visible' : '')}>
              {avatarMutation.isPending ? (
                <span style={{ font: '500 var(--fs-meta) var(--font-mono)' }}>…</span>
              ) : (
                <Icon name="camera" size={16} />
              )}
            </div>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            disabled={avatarBusy}
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
          <div className="profile-header-info">
            <div className="profile-header-name">
              {displayName || '—'}
            </div>
            <div className="profile-header-meta">
              {planLoaded ? (trialLabel ?? PLAN_LABEL[plan] ?? plan) : '…'}
            </div>
            <div className="profile-avatar-actions">
              <button
                ref={photoRef}
                type="button"
                className="profile-avatar-link"
                onClick={() => fileInputRef.current?.click()}
                disabled={avatarBusy}
              >
                {avatarMutation.isPending ? 'Загрузка…' : 'Сменить фото'}
              </button>
              {profile?.avatar_url && (
                <button
                  type="button"
                  className="profile-avatar-link profile-avatar-link--danger"
                  onClick={() => {
                    clearError();
                    setAskAvatarDelete(true);
                  }}
                  disabled={avatarBusy}
                >
                  Удалить аватар
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="profile-field">
          <label className="label" htmlFor="profile-name">Отображаемое имя</label>
          <form className="profile-field-row" onSubmit={handleSaveName}>
            <input
              ref={nameRef}
              id="profile-name"
              className="input"
              value={nameInput}
              disabled={!profileLoaded || nameMutation.isPending}
              onChange={(e) => {
                setNameInput(e.target.value);
                setSavedFlash(false);
              }}
              placeholder={profileLoaded ? 'Ваше имя' : 'Загрузка…'}
              maxLength={80}
            />
            <button
              type="submit"
              className="btn btn--primary profile-save-btn"
              disabled={!isDirty || nameMutation.isPending}
            >
              {nameMutation.isPending ? 'Сохраняем…' : savedFlash && !isDirty ? '✓ Сохранено' : 'Сохранить'}
            </button>
          </form>
          <div className="input-hint">
            Отображается в шапке студии, сайдбаре и на карточках ваших книг.
          </div>
        </div>

        <div className="profile-field">
          <div className="label">{accountLabel}</div>
          <div className="profile-readonly">
            <span className="profile-readonly-value">{accountDisplay}</span>
          </div>
        </div>

        <div className="profile-field" style={{ marginBottom: 0 }}>
          <div className="label">Тариф</div>
          <div className="profile-readonly">
            <span>{planLoaded ? (trialLabel ?? PLAN_LABEL[plan] ?? plan) : '…'}</span>
            {planLoaded && (plan === 'free' || trialLabel) && (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
                onClick={() => setShowUpgradeModal(true)}
              >
                Перейти на Pro
              </button>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={askAvatarDelete}
        message="Удалить аватар? Картинка сотрётся, вернуть её можно будет, только загрузив файл заново."
        onConfirm={onAvatarDeleteConfirmed}
        onCancel={() => setAskAvatarDelete(false)}
      />

      {showUpgradeModal && (
        <UpgradeModal
          onClose={() => setShowUpgradeModal(false)}
        />
      )}
    </div>
  );
}
