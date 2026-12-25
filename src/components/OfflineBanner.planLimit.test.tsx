// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// Настоящий IndexedDB: «другая вкладка» меняет очередь мимо памяти этой вкладки.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Запись сверх лимита Free, созданная офлайн: сервер её не примет, и автор должен это видеть.
const mocks = vi.hoisted(() => ({
  createCharacter: vi.fn(),
  deleteCharacter: vi.fn(),
  createTimelineEvent: vi.fn(),
  createArticle: vi.fn(),
  deleteArticle: vi.fn(),
  startProTrial: vi.fn(),
  profile: { plan: 'free', trial_used: false } as Record<string, unknown>,
  book: { id: 'b1', user_id: 'u1' } as Record<string, unknown> | undefined,
  ownerPlan: null as 'free' | null,
}));
vi.mock('../lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } },
}));
vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: { id: 'u1' }, session: { user: { id: 'u1' }, access_token: 't' }, isOfflineSession: false }),
}));
vi.mock('../lib/characters', () => ({
  createCharacter: mocks.createCharacter, updateCharacter: vi.fn(), deleteCharacter: mocks.deleteCharacter,
}));
vi.mock('../lib/timeline', () => ({
  createTimelineEvent: mocks.createTimelineEvent, updateTimelineEvent: vi.fn(), deleteTimelineEvent: vi.fn(), reorderTimelineEvents: vi.fn(),
}));
vi.mock('../lib/encyclopedia', () => ({
  createArticle: mocks.createArticle, updateArticle: vi.fn(), deleteArticle: mocks.deleteArticle, fetchArticles: vi.fn(),
}));
vi.mock('../lib/queries', async (orig) => ({
  ...(await orig<typeof import('../lib/queries')>()),
  useProfile: () => ({ data: mocks.profile }),
  useBook: () => ({ data: mocks.book }),
}));
vi.mock('../lib/profiles', async (orig) => ({
  ...(await orig<typeof import('../lib/profiles')>()),
  startProTrial: mocks.startProTrial,
}));
vi.mock('../lib/useBookEntitlements', () => ({ useBookEntitlements: () => ({ ownerPlan: mocks.ownerPlan }) }));
vi.mock('./UpgradeModal', () => ({ UpgradeModal: () => createElement('div', null, 'окно оплаты') }));

import { OfflineBanner } from './OfflineBanner';
import { OfflineBookCard } from './OfflineBookCard';
import { useGlobalOfflineSync } from '../lib/offlineSync';
import { OFFLINE_OUTBOX_EVENT, clearOfflineStore, listOutboxItems } from '../lib/offlineStore';
import { QUERY_KEYS } from '../lib/queries';
import { offlineArticles, offlineCharacters, offlineTimeline } from '../lib/offlineEntities';

const planLimit = () => Object.assign(new Error('[characters] plan_limit'), { code: 'P0001' });

let root: Root | null = null;
let host: HTMLDivElement;

function Probe() {
  useGlobalOfflineSync();
  return null;
}

// fake-indexeddb отвечает через настоящий setImmediate, а не через поддельные таймеры.
const tick = () => act(async () => {
  for (let i = 0; i < 5; i++) {
    await vi.advanceTimersByTimeAsync(300);
    for (let j = 0; j < 20; j++) await new Promise((r) => setImmediate(r));
  }
});

async function mount() {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => {
    root!.render(createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(MemoryRouter, null,
        createElement(Fragment, null, createElement(Probe), createElement(OfflineBanner),
          createElement(OfflineBookCard, { bookId: 'b1', chapters: [] })))));
  });
  await tick();
}

const text = () => document.body.textContent ?? '';
const button = (label: string) => {
  const found = [...document.querySelectorAll('button')].find((b) => b.textContent === label || b.getAttribute('aria-label') === label);
  if (!found) throw new Error(`нет кнопки «${label}»: ${text()}`);
  return found;
};
async function click(label: string) {
  const target = button(label);
  act(() => target.click());
  await tick();
}

/** Все промежуточные тексты страницы после действия, а не только конечный: act склеил бы кадры. */
async function framesAfter(action: () => void) {
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const frames: string[] = [];
  const observer = new MutationObserver(() => frames.push(text()));
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  env.IS_REACT_ACT_ENVIRONMENT = false;
  action();
  for (let i = 0; i < 200; i++) await new Promise((r) => setImmediate(r));
  env.IS_REACT_ACT_ENVIRONMENT = true;
  observer.disconnect();
  await tick();
  return frames.join(' | ');
}

const queueCharacter = (id = 'c1', name = 'Офлайновый') => offlineCharacters.queueCreate('b1', {
  id, name, position: 3,
} as Parameters<typeof offlineCharacters.queueCreate>[1]);

/** Другая вкладка отправила запись: из IndexedDB она исчезла, а эта вкладка об этом не знает. */
const sentByAnotherTab = (key: string) => new Promise<void>((resolve, reject) => {
  const open = indexedDB.open('avtorstudio-offline');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').delete(key);
    tx.oncomplete = () => { open.result.close(); resolve(); };
  };
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  await clearOfflineStore();
  for (const fn of [mocks.createCharacter, mocks.deleteCharacter, mocks.createTimelineEvent, mocks.createArticle, mocks.deleteArticle, mocks.startProTrial]) fn.mockReset();
  mocks.profile = { plan: 'free', trial_used: false };
  mocks.book = { id: 'b1', user_id: 'u1' };
  mocks.ownerPlan = null;
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.useRealTimers();
});

describe('OfflineBanner: запись сверх лимита', () => {
  it('называет запись и причину вместо вечной «Синхронизации», удаляет по подтверждению', async () => {
    await queueCharacter();
    mocks.createCharacter.mockRejectedValue(planLimit());
    await mount();

    expect(text()).toContain('Персонаж «Офлайновый» не отправлен: лимит бесплатного тарифа');
    expect(text()).not.toContain('Синхронизация');
    expect(text()).toContain('1 не отправлено: лимит тарифа'); // карточка книги
    expect(text()).not.toContain('ждёт сети');
    // Имя из рукописи не должно попасть в Вебвизор: ни из плашки, ни из диалога.
    expect(button('Удалить').closest('.ym-hide-content')).not.toBeNull();

    await click('Удалить');
    expect(await listOutboxItems()).toHaveLength(1); // до подтверждения запись цела
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.closest('.ym-hide-content')).not.toBeNull();
    const frames = await framesAfter(() => [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Удалить')!.click());

    expect(await listOutboxItems()).toHaveLength(0);
    expect(text()).not.toContain('не отправлен');
    expect(frames).not.toContain('Синхронизация');
    expect(frames).not.toContain('ждёт сети');
    expect(mocks.deleteCharacter).not.toHaveBeenCalled();
  });

  it('статья сверх лимита: своё название, свой текст лимита, удаление без сервера', async () => {
    await offlineArticles.queueCreate('b1', {
      id: 'a1', title: 'Папка', aliases: [], category: null, body: '', match_lowercase: true,
    });
    mocks.createArticle.mockRejectedValue(planLimit());
    await mount();
    expect(text()).toContain('Статья «Папка» не отправлена: лимит бесплатного тарифа');

    await click('Расширить лимит');
    expect(text()).toContain('11-я статья — попробуйте Pro бесплатно');
    await click('Отмена');

    await click('Удалить');
    const dialog = document.querySelector('[role="alertdialog"]')!;
    act(() => [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Удалить')!.click());
    await tick();
    expect(await listOutboxItems()).toHaveLength(0);
    expect(mocks.deleteArticle).not.toHaveBeenCalled();
  });

  it('«Удалить» не трогает сервер, если запись уже отправила другая вкладка', async () => {
    await queueCharacter();
    mocks.createCharacter.mockRejectedValue(planLimit());
    await mount();
    await sentByAnotherTab(offlineCharacters.key('c1'));

    await click('Удалить');
    const dialog = document.querySelector('[role="alertdialog"]')!;
    act(() => [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Удалить')!.click());
    await tick();

    expect(mocks.deleteCharacter).not.toHaveBeenCalled();
    expect(await listOutboxItems()).toHaveLength(0);
    expect(text()).not.toContain('не отправлен');
    // Автор нажал «Удалить», а запись цела: окно не должно закрываться молча.
    // Закрытие окна здесь не проверить: анимация выхода в jsdom не заканчивается.
    expect(text()).toContain('Записи «Офлайновый» уже нет в очереди');
    expect(button('Понятно')).toBeDefined();
  });

  it('при возврате на вкладку плашка о записи, отправленной другой вкладкой, пропадает', async () => {
    await queueCharacter();
    mocks.createCharacter.mockRejectedValue(planLimit());
    await mount();
    await sentByAnotherTab(offlineCharacters.key('c1'));

    act(() => { window.dispatchEvent(new Event('focus')); });
    await tick();

    expect(text()).not.toContain('не отправлен');
    expect(text()).not.toContain('Синхронизация');
  });

  it('после отказа по лимиту перечитывает список один раз, а не на каждой попытке', async () => {
    const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
    const reread = () => invalidate.mock.calls.filter(([f]) => JSON.stringify(f?.queryKey) === JSON.stringify(QUERY_KEYS.characters('b1'))).length;
    await queueCharacter();
    mocks.createCharacter.mockRejectedValue(planLimit());
    await mount();
    expect(reread()).toBe(1);

    act(() => { window.dispatchEvent(new CustomEvent(OFFLINE_OUTBOX_EVENT)); });
    await tick();

    expect(mocks.createCharacter.mock.calls.length).toBeGreaterThan(1);
    expect(reread()).toBe(1);
    invalidate.mockRestore();
  });

  it('после включения пробного Pro запись уходит без перезагрузки', async () => {
    await offlineTimeline.queueCreate('b1', {
      id: 'e1', title: 'Битва', position: 10, chapter_id: null,
    } as Parameters<typeof offlineTimeline.queueCreate>[1]);
    mocks.createTimelineEvent.mockRejectedValueOnce(planLimit()).mockResolvedValue({});
    mocks.startProTrial.mockResolvedValue({ trial_used: true });
    await mount();
    expect(text()).toContain('Событие «Битва» не отправлено');

    await click('Расширить лимит');
    await click('Включить 7 дней Pro бесплатно');

    expect(mocks.createTimelineEvent).toHaveBeenCalledTimes(2);
    expect(await listOutboxItems()).toHaveLength(0);
    expect(text()).not.toContain('не отправлено');
  });

  it.each([
    ['пробный период доступен', false, 'Купить Pro'],
    ['пробный период использован', true, 'Перейти на Pro →'],
  ])('покупка из плашки открывает окно оплаты: %s', async (_name, trialUsed, label) => {
    mocks.profile = { plan: 'free', trial_used: trialUsed };
    await queueCharacter();
    mocks.createCharacter.mockRejectedValue(planLimit());
    await mount();

    await click('Расширить лимит');
    await click(label);

    expect(text()).toContain('окно оплаты');
  });

  it('соавтору покупку не предлагает', async () => {
    mocks.ownerPlan = 'free';
    mocks.book = { id: 'b1', user_id: 'owner' };
    await queueCharacter();
    mocks.createCharacter.mockRejectedValue(planLimit());
    await mount();

    await click('Расширить лимит');

    expect(text()).toContain('Расширить лимит может только владелец');
    expect(text()).not.toContain('Купить Pro');
  });

  it('пока неизвестно, чья книга, расширить лимит нельзя', async () => {
    mocks.book = undefined;
    await queueCharacter();
    mocks.createCharacter.mockRejectedValue(planLimit());
    await mount();

    expect(button('Расширить лимит').disabled).toBe(true);
  });

  it('скрытая запись не прячет остальные', async () => {
    await queueCharacter('c1', 'Первый');
    await queueCharacter('c2', 'Второй');
    mocks.createCharacter.mockRejectedValue(planLimit());
    await mount();
    expect(text()).toContain('«Первый» не отправлен');

    await click('Скрыть уведомление');
    expect(text()).toContain('«Второй» не отправлен');

    await click('Скрыть уведомление');
    expect(text()).not.toContain('не отправлен:');
    expect(text()).not.toContain('Синхронизация');
  });

  it('другая ошибка сервера баннер не меняет', async () => {
    await queueCharacter();
    mocks.createCharacter.mockRejectedValue(Object.assign(new Error('row-level security'), { code: '42501' }));
    await mount();

    expect(text()).toContain('Синхронизация офлайн-правок (1)');
    expect(text()).not.toContain('лимит');
  });
});
