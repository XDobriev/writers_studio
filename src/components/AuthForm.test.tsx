// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const mockStartLogin = vi.fn();
let mockVkBusy = false;
let mockVkError: string | null = null;
const mockSignUp = vi.fn(async () => ({ error: null }));

vi.mock('../lib/useVkAuth', () => ({
  useVkAuth: () => ({
    startLogin: mockStartLogin,
    busy: mockVkBusy,
    error: mockVkError,
    clearError: vi.fn(),
  }),
}));

vi.mock('../lib/auth', () => ({
  useAuth: () => ({
    signIn: vi.fn(),
    signUp: mockSignUp,
    resetPasswordForEmail: vi.fn(),
  }),
  translateAuthError: (s: string) => s,
}));

vi.mock('../lib/queries', () => ({
  useRegistrationOpen: () => ({ data: true }),
}));

import { AuthForm } from './AuthForm';
import { hasStoredPdConsent } from '../lib/socialAuth';

let root: Root;
let container: HTMLDivElement;

const fakeTgAuth = {
  tgSlotRef: { current: null },
  busy: false,
  error: null,
  clearError: vi.fn(),
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  mockStartLogin.mockReset();
  mockVkBusy = false;
  mockVkError = null;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function renderForm(initialEntry = '/login') {
  act(() => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [initialEntry] },
        createElement(AuthForm, { telegramAuth: fakeTgAuth })
      )
    );
  });
}

describe('AuthForm with VK ID button', () => {
  it('always renders the VK ID button on the signin tab', () => {
    renderForm('/login');
    const buttons = Array.from(container.querySelectorAll('button'));
    const vkBtn = buttons.find((b) => b.textContent?.includes('Войти через VK ID'));
    expect(vkBtn).toBeDefined();
    expect(vkBtn?.disabled).toBe(false);
  });

  it('calls startLogin when clicking the VK ID button', async () => {
    renderForm('/login');
    const buttons = Array.from(container.querySelectorAll('button'));
    const vkBtn = buttons.find((b) => b.textContent?.includes('Войти через VK ID'));
    expect(vkBtn).toBeDefined();

    await act(async () => {
      vkBtn?.click();
    });

    expect(mockStartLogin).toHaveBeenCalledTimes(1);
  });

  it('disables the VK button on signup tab if consent is not given', () => {
    renderForm('/login?tab=signup');
    const buttons = Array.from(container.querySelectorAll('button'));
    const vkBtn = buttons.find((b) => b.textContent?.includes('Зарегистрироваться через VK ID'));
    expect(vkBtn).toBeDefined();
    expect(vkBtn?.disabled).toBe(true);
  });

  it('shows connecting state when VK auth is busy', () => {
    mockVkBusy = true;
    renderForm('/login');
    const buttons = Array.from(container.querySelectorAll('button'));
    const vkBtn = buttons.find((b) => b.textContent?.includes('Подключение VK…'));
    expect(vkBtn).toBeDefined();
    expect(vkBtn?.disabled).toBe(true);
  });
});

describe('согласие на письма при регистрации', () => {
  it.each([false, true])('передаёт галочку в signUp: %s', async (marketing) => {
    mockSignUp.mockClear();
    renderForm('/login?tab=signup');
    const [required, optional] = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    act(() => required.click());
    if (marketing) act(() => optional.click());
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(mockSignUp).toHaveBeenCalledWith('', '', marketing);
  });
});

describe('согласие на обработку ПДн', () => {
  it('обязательная галочка ссылается на отдельный документ и на политику', () => {
    renderForm('/login?tab=signup');
    const label = container.querySelector('input[type="checkbox"]')!.closest('label')!;
    const links = Array.from(label.querySelectorAll('a'), (a) => [a.getAttribute('href'), a.textContent]);
    expect(links).toEqual([
      ['/consent', 'согласие на обработку персональных данных'],
      ['/privacy', 'Политикой конфиденциальности'],
    ]);
  });
});

describe('согласие для входа через соцсети', () => {
  it('запоминается по галочке и сбрасывается при смене вкладки', () => {
    sessionStorage.clear();
    renderForm('/login?tab=signup');
    act(() => container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(hasStoredPdConsent()).toBe(true);
    act(() => container.querySelector<HTMLButtonElement>('[role="tab"]')!.click());
    expect(hasStoredPdConsent()).toBe(false);
  });
});

describe('отказ новому аккаунту через соцсеть', () => {
  const hint = () => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Перейти к регистрации');
  const selectedTab = () => container.querySelector('[role="tab"][aria-selected="true"]')?.textContent;

  it('предлагает перейти к регистрации и переключает вкладку', () => {
    mockVkError = 'VK: consent_required';
    renderForm('/login');
    act(() => hint()!.click());
    expect(selectedTab()).toBe('Регистрация');
    expect(hint()).toBeUndefined();
  });

  it('не предлагает при другой ошибке', () => {
    mockVkError = 'VK: что-то другое';
    renderForm('/login');
    expect(hint()).toBeUndefined();
  });
});
