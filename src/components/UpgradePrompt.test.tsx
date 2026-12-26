// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

let mockProfile: any = null;
const mockStartProTrial = vi.fn();
const mockGetProfile = vi.fn();
const mockSetQueryData = vi.fn();
const mockInvalidateQueries = vi.fn();

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: { id: 'u1' } }),
}));

vi.mock('../lib/queries', () => ({
  useProfile: () => ({ data: mockProfile }),
  QUERY_KEYS: { profile: (id: string) => ['profile', id] },
}));

vi.mock('../lib/profiles', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/profiles')>();
  return {
    ...actual,
    startProTrial: () => mockStartProTrial(),
    getProfile: () => mockGetProfile(),
  };
});

vi.mock('./UpgradeModal', () => ({
  UpgradeModal: () => createElement('div', { 'data-testid': 'upgrade-modal' }),
}));

import { UpgradePrompt } from './UpgradePrompt';

let root: Root | null = null;

function mount(props: {
  open: boolean;
  feature: string;
  onClose?: () => void;
  onTrialActivated?: () => void;
  ownerPlan?: 'paid' | 'free' | 'unknown' | null;
}): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  act(() => {
    root!.render(
      createElement(UpgradePrompt, {
        open: props.open,
        feature: props.feature,
        onClose: props.onClose ?? vi.fn(),
        onTrialActivated: props.onTrialActivated,
        ownerPlan: props.ownerPlan,
      }),
    );
  });
  return el;
}

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    setQueryData: mockSetQueryData,
    invalidateQueries: mockInvalidateQueries,
  }),
}));

beforeEach(() => {
  mockProfile = {
    user_id: 'u1',
    plan: 'free',
    plan_expires_at: null,
    trial_started_at: null,
    trial_ends_at: null,
    trial_used: false,
  };
  mockStartProTrial.mockReset();
  mockSetQueryData.mockReset();
  mockInvalidateQueries.mockReset();
});

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('UpgradePrompt', () => {
  it('в чужой книге не предлагает купить Pro и не даёт включить триал', () => {
    const el = mount({ open: true, feature: 'characters', ownerPlan: 'free' });
    expect(el.textContent).toContain('Действует тариф владельца книги: на бесплатном плане — до 3 персонажей.');
    expect(el.textContent).toContain('Понятно');
    expect(el.textContent).not.toContain('Включить 7 дней Pro');
    expect(el.textContent).not.toContain('Перейти на Pro');
    expect(el.textContent).not.toContain('Купить Pro');
  });

  it('тариф владельца неизвестен: не называет его бесплатным и не предлагает Pro', () => {
    const el = mount({ open: true, feature: 'timeline', ownerPlan: 'unknown' });
    expect(el.textContent).toContain('Проверить его сейчас не удалось');
    expect(el.textContent).not.toContain('бесплатн');
    expect(el.textContent).not.toContain('Pro');
    expect(el.textContent).toContain('Понятно');
  });

  it('не рендерит ничего, если open: false', () => {
    const el = mount({ open: false, feature: 'characters' });
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });

  it('рендерит предложение 7-дневного триала для characters, когда trial_used: false', () => {
    const el = mount({ open: true, feature: 'characters' });
    expect(el.querySelector('[role="dialog"]')).not.toBeNull();
    expect(el.textContent).toContain('Добавьте четвёртого героя');
    expect(el.textContent).toContain('В бесплатной книге три героя. Включите 7 дней Pro без карты');
    expect(el.textContent).toContain('Включить 7 дней Pro бесплатно');
    expect(el.textContent).toContain('Купить Pro');
  });

  it('рендерит предложение 7-дневного триала для timeline, когда trial_used: false', () => {
    const el = mount({ open: true, feature: 'timeline' });
    expect(el.querySelector('[role="dialog"]')).not.toBeNull();
    expect(el.textContent).toContain('Добавьте одиннадцатое событие');
    expect(el.textContent).toContain('В бесплатной книге десять событий хронологии. Включите 7 дней Pro без карты');
    expect(el.textContent).toContain('Включить 7 дней Pro бесплатно');
  });

  it('рендерит предложение 7-дневного триала для books, когда trial_used: false', () => {
    const el = mount({ open: true, feature: 'books' });
    expect(el.querySelector('[role="dialog"]')).not.toBeNull();
    expect(el.textContent).toContain('Начните вторую книгу');
    expect(el.textContent).toContain('Бесплатно можно вести одну книгу. Включите 7 дней Pro без карты');
    expect(el.textContent).toContain('Включить 7 дней Pro бесплатно');
    expect(el.textContent).toContain('Купить Pro');
  });

  it('активирует триал в 1 клик, инвалидирует кэш и вызывает onTrialActivated', async () => {
    const onClose = vi.fn();
    const onTrialActivated = vi.fn();
    const nowIso = new Date().toISOString();
    const endsIso = new Date(Date.now() + 7 * 86400000).toISOString();

    mockStartProTrial.mockResolvedValueOnce({
      trial_started_at: nowIso,
      trial_ends_at: endsIso,
      trial_used: true,
    });

    const el = mount({ open: true, feature: 'characters', onClose, onTrialActivated });
    const trialBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Включить 7 дней Pro бесплатно')
    );
    expect(trialBtn).toBeDefined();

    await act(async () => {
      trialBtn?.click();
    });

    expect(mockStartProTrial).toHaveBeenCalledTimes(1);
    expect(mockSetQueryData).toHaveBeenCalledWith(['profile', 'u1'], expect.any(Function));
    expect(mockInvalidateQueries).toHaveBeenCalledWith({ queryKey: ['profile', 'u1'] });
    expect(onClose).toHaveBeenCalled();
    expect(onTrialActivated).toHaveBeenCalledTimes(1);
    expect(onTrialActivated.mock.invocationCallOrder[0]).toBeLessThan(onClose.mock.invocationCallOrder[0]);
  });

  it('показывает ошибку, если RPC startProTrial упал', async () => {
    const onClose = vi.fn();
    const onTrialActivated = vi.fn();
    mockStartProTrial.mockRejectedValueOnce(new Error('Сетевой сбой при активации'));

    const el = mount({ open: true, feature: 'characters', onClose, onTrialActivated });
    const trialBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Включить 7 дней Pro бесплатно')
    );

    await act(async () => {
      trialBtn?.click();
    });

    expect(mockStartProTrial).toHaveBeenCalledTimes(1);
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Сетевой сбой при активации');
    expect(onClose).not.toHaveBeenCalled();
    expect(onTrialActivated).not.toHaveBeenCalled();
  });

  it.each([
    ['идёт', new Date(Date.now() + 86_400_000).toISOString(), true],
    ['закончилась', new Date(Date.now() - 86_400_000).toISOString(), false],
  ])('проба уже включилась сама и %s: профиль перечитывается, код ошибки не показывается', async (_name, endsAt, opens) => {
    const onClose = vi.fn();
    const onTrialActivated = vi.fn();
    const fresh = { ...mockProfile, trial_used: true, trial_started_at: endsAt, trial_ends_at: endsAt };
    mockStartProTrial.mockRejectedValueOnce({ code: 'P0001', message: 'trial_already_used' });
    mockGetProfile.mockResolvedValueOnce(fresh);

    const el = mount({ open: true, feature: 'characters', onClose, onTrialActivated });
    await act(async () => {
      Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Включить 7 дней Pro бесплатно'))!.click();
    });

    expect(mockSetQueryData).toHaveBeenCalledWith(['profile', 'u1'], fresh);
    expect(onTrialActivated).toHaveBeenCalledTimes(opens ? 1 : 0);
    expect(onClose).toHaveBeenCalledTimes(opens ? 1 : 0);
    expect(el.textContent).not.toContain('trial_already_used');
    expect(el.querySelector('[role="alert"]')?.textContent ?? '').toBe(opens ? '' : 'Пробная неделя Pro на этом аккаунте уже была.');
  });

  it('активирует триал для books в 1 клик, инвалидирует кэш и вызывает onTrialActivated', async () => {
    const onClose = vi.fn();
    const onTrialActivated = vi.fn();
    const nowIso = new Date().toISOString();
    const endsIso = new Date(Date.now() + 7 * 86400000).toISOString();

    mockStartProTrial.mockResolvedValueOnce({
      trial_started_at: nowIso,
      trial_ends_at: endsIso,
      trial_used: true,
    });

    const el = mount({ open: true, feature: 'books', onClose, onTrialActivated });
    const trialBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Включить 7 дней Pro бесплатно')
    );
    expect(trialBtn).toBeDefined();

    await act(async () => {
      trialBtn?.click();
    });

    expect(mockStartProTrial).toHaveBeenCalledTimes(1);
    expect(mockSetQueryData).toHaveBeenCalledWith(['profile', 'u1'], expect.any(Function));
    expect(mockInvalidateQueries).toHaveBeenCalledWith({ queryKey: ['profile', 'u1'] });
    expect(onClose).toHaveBeenCalled();
    expect(onTrialActivated).toHaveBeenCalledTimes(1);
    expect(onTrialActivated.mock.invocationCallOrder[0]).toBeLessThan(onClose.mock.invocationCallOrder[0]);
  });

  it('активирует триал без onTrialActivated и вызывает onClose', async () => {
    const onClose = vi.fn();
    const nowIso = new Date().toISOString();
    const endsIso = new Date(Date.now() + 7 * 86400000).toISOString();

    mockStartProTrial.mockResolvedValueOnce({
      trial_started_at: nowIso,
      trial_ends_at: endsIso,
      trial_used: true,
    });

    const el = mount({ open: true, feature: 'books', onClose });
    const trialBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Включить 7 дней Pro бесплатно')
    );
    expect(trialBtn).toBeDefined();

    await act(async () => {
      trialBtn?.click();
    });

    expect(mockStartProTrial).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('гарантирует вызов onClose через finally, даже если onTrialActivated выбросил ошибку', async () => {
    const onClose = vi.fn();
    const onTrialActivated = vi.fn().mockImplementation(() => {
      throw new Error('Сбой в колбэке возобновления');
    });
    const nowIso = new Date().toISOString();
    const endsIso = new Date(Date.now() + 7 * 86400000).toISOString();

    mockStartProTrial.mockResolvedValueOnce({
      trial_started_at: nowIso,
      trial_ends_at: endsIso,
      trial_used: true,
    });

    const el = mount({ open: true, feature: 'books', onClose, onTrialActivated });
    const trialBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Включить 7 дней Pro бесплатно')
    );
    expect(trialBtn).toBeDefined();

    await act(async () => {
      trialBtn?.click();
    });

    expect(onTrialActivated).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onTrialActivated.mock.invocationCallOrder[0]).toBeLessThan(onClose.mock.invocationCallOrder[0]);
  });

  it('показывает стандартный диалог «Перейти на Pro →», если триал уже использован', () => {
    mockProfile.trial_used = true;
    const el = mount({ open: true, feature: 'characters' });

    expect(el.textContent).toContain('Новые герои открываются в Pro');
    expect(el.textContent).toContain('Перейти на Pro →');
    expect(el.textContent).not.toContain('Включить 7 дней Pro бесплатно');
  });

  it('показывает стандартный диалог «Перейти на Pro →» для feature="books", если триал уже использован', () => {
    mockProfile.trial_used = true;
    const el = mount({ open: true, feature: 'books' });

    expect(el.textContent).toContain('Новые книги открываются в Pro');
    expect(el.textContent).toContain('Перейти на Pro →');
    expect(el.textContent).not.toContain('Включить 7 дней Pro бесплатно');
  });

  it('показывает стандартный диалог «Перейти на Pro →» для feature="books", если trial_started_at уже установлен', () => {
    mockProfile.trial_started_at = new Date().toISOString();
    const el = mount({ open: true, feature: 'books' });

    expect(el.textContent).toContain('Новые книги открываются в Pro');
    expect(el.textContent).toContain('Перейти на Pro →');
    expect(el.textContent).not.toContain('Включить 7 дней Pro бесплатно');
  });

  it('показывает стандартный диалог «Перейти на Pro →» для feature="books", если пользователь уже на тарифе pro', () => {
    mockProfile.plan = 'pro';
    mockProfile.plan_expires_at = new Date(Date.now() + 86400000).toISOString();
    const el = mount({ open: true, feature: 'books' });

    expect(el.textContent).toContain('Новые книги открываются в Pro');
    expect(el.textContent).toContain('Перейти на Pro →');
    expect(el.textContent).not.toContain('Включить 7 дней Pro бесплатно');
  });

  it('показывает стандартный диалог «Перейти на Pro →» для feature="books", если profile равен null', () => {
    mockProfile = null;
    const el = mount({ open: true, feature: 'books' });

    expect(el.textContent).toContain('Новые книги открываются в Pro');
    expect(el.textContent).toContain('Перейти на Pro →');
    expect(el.textContent).not.toContain('Включить 7 дней Pro бесплатно');
  });

  it('у продолжения свой повод: что переедет во второй том', () => {
    const el = mount({ open: true, feature: 'sequel' });
    expect(el.textContent).toContain('Начните второй том с героями первого');
    expect(el.textContent).toContain('героев со связями, карту, энциклопедию, заметки и хронологию');
    expect(el.textContent).toContain('Включить 7 дней Pro бесплатно');
  });

  it('после пробы окно продолжения не зовёт его второй книгой', () => {
    mockProfile.trial_used = true;
    const el = mount({ open: true, feature: 'sequel' });
    expect(el.textContent).toContain('Продолжение серии открывается в Pro');
    expect(el.textContent).not.toContain('Включить 7 дней Pro бесплатно');
  });

  it('у замка на экспорте предлагает 7 дней Pro (D-15)', () => {
    const el = mount({ open: true, feature: 'export' });

    expect(el.textContent).toContain('Нужен файл Word или книга для читалки?');
    expect(el.textContent).toContain('Без Pro доступны HTML');
    expect(el.textContent).toContain('Включить 7 дней Pro бесплатно');
  });

  it('показывает стандартный диалог «Перейти на Pro →» для feature="export", если проба уже была', () => {
    mockProfile.trial_used = true;
    const el = mount({ open: true, feature: 'export' });

    expect(el.textContent).toContain('Форматы для Word и читалок в Pro');
    expect(el.textContent).toContain('DOCX, EPUB, FB2 и PDF');
    expect(el.textContent).toContain('Перейти на Pro →');
    expect(el.textContent).not.toContain('Включить 7 дней Pro бесплатно');
  });
});
