// @vitest-environment jsdom
// Браузер без IndexedDB (L-32): сохранение на устройстве не обещаем, текст даём скопировать.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/useBookEntitlements', () => ({ useBookEntitlements: () => ({ ownerPlan: null }) }));
vi.mock('./UpgradeModal', () => ({ UpgradeModal: () => null }));

import { OfflineBanner } from './OfflineBanner';
import { OfflineBookCard } from './OfflineBookCard';
import { clearOfflineStore, upsertOutboxItem } from '../lib/offlineStore';

let root: Root;
let host: HTMLDivElement;
const writeText = vi.fn<(t: string) => Promise<void>>();

const setOnline = (v: boolean) => Object.defineProperty(navigator, 'onLine', { value: v, configurable: true });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const unload = () => {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
};
const copyButton = () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Скопировать текст');

beforeEach(async () => {
  await clearOfflineStore();
  setOnline(false);
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => {
    // Страница редактора: здесь плашка статуса скрыта, но не тогда, когда текст под угрозой.
    root.render(createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(MemoryRouter, { initialEntries: ['/books/b1/editor'] }, createElement(OfflineBanner))));
  });
  await settle();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setOnline(true);
});

const queueText = async () => {
  await act(async () => {
    await upsertOutboxItem({
      id: 'chapter:c1', kind: 'chapter_update', entityId: 'c1', bookId: 'b1',
      patch: { content: '<p>Первый абзац</p><p>Второй</p>' }, baseUpdatedAt: 'v1', queuedAt: 1,
    });
    await upsertOutboxItem({
      id: 'character:h1', kind: 'character_update', entityId: 'h1', bookId: 'b1',
      patch: { name: 'Мира', backstory: 'Родом из порта' }, queuedAt: 2,
    });
  });
  await settle();
};

describe('OfflineBanner без локального хранилища', () => {
  it('говорит, что изменения только в этой вкладке, и не обещает устройство', () => {
    expect(host.textContent).toContain('Изменения пока только в этой вкладке');
    expect(host.textContent).not.toContain('на устройстве');
  });

  it('«Скопировать текст» кладёт в буфер всё неотправленное без разметки', async () => {
    await queueText();
    await act(async () => { copyButton()!.click(); });
    expect(writeText).toHaveBeenCalledExactlyOnceWith('Первый абзац\n\nВторой\n\n———\n\nМира\n\nРодом из порта');
    expect(host.textContent).toContain('Скопировано');
  });

  it('буфер обмена недоступен: сообщает, а не молчит', async () => {
    await queueText();
    writeText.mockRejectedValue(new Error('denied'));
    await act(async () => { copyButton()!.click(); });
    expect(host.textContent).toContain('Не удалось скопировать');
  });

  it('карточка книги не называет её доступной офлайн', async () => {
    const card = document.body.appendChild(document.createElement('div'));
    const cardRoot = createRoot(card);
    act(() => { cardRoot.render(createElement(OfflineBookCard, { bookId: 'b1', chapters: [] })); });
    await settle();
    expect(card.textContent).toContain('Офлайн-доступ не работает');
    expect(card.textContent).not.toContain('Доступна офлайн');
    expect(card.textContent).not.toContain('будут сохраняться на устройстве');
    act(() => cardRoot.unmount());
    card.remove();
  });

  it('пока есть неотправленное, закрытие вкладки спрашивает подтверждение', async () => {
    expect(unload()).toBe(false);
    await queueText();
    expect(unload()).toBe(true);
  });
});
