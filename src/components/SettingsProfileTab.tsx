import { useState, useEffect, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth, translateAuthError } from '../lib/auth';
import { updateDisplayName, type Profile } from '../lib/profiles';
import { useProfile, QUERY_KEYS } from '../lib/queries';
import { PasswordInput } from './PasswordInput';
import { plural } from '../lib/i18n';
import { SettingsLetters } from './SettingsLetters';
import { toUserMessage } from '../lib/errors';
import { isTouchScreen } from '../lib/newChapterFocus';
import { useFocusIfLost } from '../lib/useModalFocus';

const FL: CSSProperties = { font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-3)', marginBottom: 4 };
const FG: CSSProperties = { display: 'flex', flexDirection: 'column' };
const ROW: CSSProperties = { display: 'flex', gap: 8 };
const H = 38;

export function SettingsProfileTab() {
  const navigate = useNavigate();
  const { user, signOut, signingOut, updatePassword } = useAuth();
  const queryClient = useQueryClient();
  const { data: profile, isError: loadFailed, refetch } = useProfile(user?.id);

  const isTelegram = user?.user_metadata?.provider === 'telegram';
  const isVk = user?.user_metadata?.provider === 'vk';
  const accountLabel = isTelegram ? 'Telegram' : isVk ? 'ВКонтакте' : 'Email';
  const accountDisplay = isTelegram
    ? (user?.user_metadata?.telegram_username ? `@${user.user_metadata.telegram_username}` : `Telegram ID: ${user?.user_metadata?.telegram_id ?? ''}`)
    : isVk
      ? `VK ID: ${user?.user_metadata?.vk_id ?? ''}`
      : (user?.email ?? '');

  const metaName = user?.user_metadata?.full_name ?? user?.user_metadata?.name ?? user?.user_metadata?.first_name ?? '';
  const [name, setName] = useState(metaName);
  const [nameSaving, setNameSaving] = useState(false);
  const [nameSaved, setNameSaved] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [newPass, setNewPass] = useState('');
  const [passSaving, setPassSaving] = useState(false);
  const [passError, setPassError] = useState<string | null>(null);
  const [passSaved, setPassSaved] = useState(false);

  // Согласие меняется и вне этой вкладки (отписка по ссылке), а кэш профиля живёт дольше перезагрузки.
  const userId = user?.id;
  useEffect(() => {
    if (userId) void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile(userId) });
  }, [userId, queryClient]);

  const profileLoaded = profile !== undefined;
  const savedDisplayName = profile?.display_name;

  useEffect(() => {
    if (profileLoaded) {
      setName(savedDisplayName ?? metaName);
    }
  }, [profileLoaded, savedDisplayName, metaName]);

  const isNameDirty = name.trim() !== (profile?.display_name ?? '').trim();

  const handleSaveName = async () => {
    if (!user || !profileLoaded || nameSaving || !isNameDirty) return;
    setNameSaving(true); setNameError(null);
    try {
      await updateDisplayName(user.id, name);
      queryClient.setQueryData<Profile | null>(QUERY_KEYS.profile(user.id), (prev) =>
        prev ? { ...prev, display_name: name.trim() || null } : prev,
      );
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile(user.id) });
      setNameSaved(true);
    } catch (e) {
      setNameError(toUserMessage(e, 'Имя не сохранилось. Попробуйте ещё раз.'));
    } finally {
      setNameSaving(false);
    }
  };

  const handleSavePass = async () => {
    if (newPass.length < 6) { setPassError('Минимум 6 символов'); return; }
    setPassSaving(true); setPassError(null);
    try {
      const { error } = await updatePassword(newPass);
      if (error) setPassError(translateAuthError(error));
      else { setPassSaved(true); setNewPass(''); }
    } finally {
      setPassSaving(false);
    }
  };

  // После записи кнопка остаётся отключённой: фокус — в её поле. На сенсорном экране это открыло бы клавиатуру.
  const field = (id: string) => () => (isTouchScreen() ? null : document.getElementById(id));
  useFocusIfLost(nameSaved && !nameSaving, field('settings-name'));
  useFocusIfLost(passSaved && !passSaving, field('settings-new-password'));

  return (
    <div id="sm-panel-profile" role="tabpanel" aria-labelledby="sm-tab-profile" tabIndex={0} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={FG}>
        <label htmlFor="settings-name" style={FL}>Имя</label>
        <form style={ROW} onSubmit={(e) => { e.preventDefault(); void handleSaveName(); }}>
          <input
            id="settings-name"
            className="input"
            // До загрузки профиля имя ещё неизвестно, а набранное стёрлось бы пришедшим.
            value={profileLoaded ? name : ''}
            disabled={!profileLoaded}
            // Дописанное во время записи стёрлось бы сохранённым; readOnly, а не disabled, оставляет фокус.
            readOnly={nameSaving}
            onChange={(e) => { setName(e.target.value); setNameSaved(false); setNameError(null); }}
            placeholder={profileLoaded ? 'Ваше имя' : loadFailed ? 'Не загрузилось' : 'Загрузка…'}
            maxLength={100}
            style={{ flex: 1, minWidth: 0, fontSize: 'var(--fs-ui)', height: H }}
          />
          <button
            type="submit"
            className="btn btn--primary"
            style={{ fontSize: 'var(--fs-ui)', padding: '0 14px', height: H, flexShrink: 0, minWidth: 88 }}
            disabled={!profileLoaded || nameSaving || !isNameDirty}
          >
            {nameSaving ? '…' : nameSaved ? '✓' : 'Сохранить'}
          </button>
        </form>
        {!profileLoaded && loadFailed && (
          <div role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6, font: '400 var(--fs-sm)/1.4 var(--font-ui)', color: 'var(--ink-2)' }}>
            <span>Профиль не загрузился. Имя и словарь на месте.</span>
            <button
              type="button"
              className="btn btn--ghost"
              style={{ flexShrink: 0 }}
              // Кнопка исчезнет вместе с фокусом: он остаётся в окне.
              onClick={(e) => { e.currentTarget.closest<HTMLElement>('[role="tabpanel"]')?.focus(); void refetch(); }}
            >
              Повторить
            </button>
          </div>
        )}
        {nameError && <span style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--danger)', marginTop: 6 }}>{nameError}</span>}
      </div>

      <div style={FG}>
        <label htmlFor="settings-account" style={FL}>{accountLabel}</label>
        <input
          id="settings-account"
          className="input"
          value={accountDisplay}
          readOnly
          style={{ fontSize: 'var(--fs-ui)', height: H, opacity: 0.5, cursor: 'default' }}
        />
      </div>

      {!isTelegram && !isVk && (
        <form style={FG} onSubmit={(e) => { e.preventDefault(); handleSavePass(); }}>
          <label htmlFor="settings-new-password" style={FL}>Новый пароль</label>
          <div style={ROW}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <PasswordInput
                id="settings-new-password"
                value={newPass}
                onChange={(v) => { setNewPass(v); setPassSaved(false); setPassError(null); }}
                placeholder="Минимум 6 символов"
                autoComplete="new-password"
                compact
              />
            </div>
            <button
              type="submit"
              className="btn btn--primary"
              style={{ fontSize: 'var(--fs-ui)', padding: '0 14px', height: H, flexShrink: 0, minWidth: 88 }}
              disabled={passSaving || !newPass}
            >
              {passSaving ? '…' : passSaved ? '✓' : 'Сменить'}
            </button>
          </div>
          {passError && <span style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--danger)', marginTop: 6 }}>{passError}</span>}
          {passSaved && <span style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ok)', marginTop: 6 }}>Пароль изменён</span>}
        </form>
      )}

      <div style={FG}>
        <label style={FL}>Пользовательский словарь</label>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: H }}>
          <span style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)' }}>
            {profileLoaded
              ? `${profile?.user_dictionary?.length ?? 0} ${plural(profile?.user_dictionary?.length ?? 0, 'слово', 'слова', 'слов')}`
              : loadFailed ? '—' : '…'}
          </span>
          <button
            className="btn btn--ghost"
            style={{ fontSize: 'var(--fs-ui)', padding: '0 10px', height: 30 }}
            onClick={() => navigate('/dictionary')}
          >
            Открыть →
          </button>
        </div>
      </div>

      <SettingsLetters profile={profile} />

      <button
        className="settings-signout-btn"
        onClick={() => signOut()}
        disabled={signingOut}
      >
        {signingOut ? 'Выходим…' : 'Выйти из аккаунта'}
      </button>
    </div>
  );
}
