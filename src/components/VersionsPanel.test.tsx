// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

let ownerPlan: 'paid' | 'free' | 'unknown' | null = null;
let ownPro = false;
let hasNamed = true;

vi.mock('../lib/useBookEntitlements', () => ({ useBookEntitlements: () => ({ ownerPlan }) }));
vi.mock('../lib/useUserDisplay', () => ({ useUserDisplay: () => ({ isPro: ownPro }) }));
vi.mock('../lib/useVersionMutations', () => ({ useVersionMutations: () => ({ createNamed: vi.fn(), remove: vi.fn() }) }));
vi.mock('../lib/queries', () => ({
  useChapterVersions: () => ({
    isLoading: false,
    data: !hasNamed ? [] : [{ id: 'v1', chapter_id: 'c1', user_id: 'me', word_count: 5, label: 'Из другого окна', trigger: 'manual', created_at: '2026-12-01T10:00:00Z' }],
  }),
}));
vi.mock('./VersionModal', () => ({ VersionModal: () => null }));
vi.mock('./ConfirmDialog', () => ({ ConfirmDialog: () => null }));

import { VersionsPanel } from './VersionsPanel';

let root: Root | null = null;
let el: HTMLElement;

function mount(isPro: boolean) {
  el = document.createElement('div');
  root = createRoot(el);
  act(() => {
    root!.render(createElement(VersionsPanel, { chapterId: 'c1', bookId: 'b1', userId: 'me', currentContent: '', isPro }));
  });
  return el.textContent ?? '';
}

beforeEach(() => { ownerPlan = null; ownPro = false; hasNamed = true; });
afterEach(() => act(() => root?.unmount()));

describe('VersionsPanel: тариф книги', () => {
  it('своя бесплатная книга: именованные скрыты, предлагается Pro', () => {
    const text = mount(false);
    expect(text).not.toContain('Из другого окна');
    expect(text).toContain('Именованные версии и 30 дней истории — Pro');
    expect(el.querySelector('.chip')).not.toBeNull();
  });

  it('чужая бесплатная книга: вместо предложения купить — тариф владельца', () => {
    ownerPlan = 'free';
    const text = mount(false);
    expect(text).toContain('Хранятся последние 10 копий: действует тариф владельца книги.');
    expect(text).not.toContain('30 дней истории');
    expect(text).not.toContain('+ Сохранить текущую версию');
    // Чип «Pro» и пустой раздел читались бы как предложение купить.
    expect(el.querySelector('.chip')).toBeNull();
    expect(text).not.toContain('Именованные версии');
  });

  it('тариф владельца неизвестен: про него и про 10 копий ничего не утверждаем', () => {
    ownerPlan = 'unknown';
    const text = mount(false);
    expect(text).not.toContain('тариф владельца');
    expect(text).not.toContain('последние 10 копий');
    expect(el.querySelector('.chip')).toBeNull();
  });

  it('платный соавтор в бесплатной книге без именованных версий не видит чип «Pro»', () => {
    ownerPlan = 'free';
    ownPro = true;
    hasNamed = false;
    const text = mount(false);
    expect(el.querySelector('.chip')).toBeNull();
    expect(text).not.toContain('Именованные версии');
  });

  it('платный соавтор в бесплатной книге видит имеющиеся именованные, но новых не создаёт', () => {
    ownerPlan = 'free';
    ownPro = true;
    const text = mount(false);
    expect(text).toContain('Из другого окна');
    expect(text).not.toContain('+ Сохранить текущую версию');
    expect(el.querySelector('[aria-label="Удалить версию"]')).not.toBeNull();
  });

  it('платная книга: именованные видны и создаются, предложения Pro нет', () => {
    ownerPlan = 'paid';
    const text = mount(true);
    expect(text).toContain('Из другого окна');
    expect(text).toContain('+ Сохранить текущую версию');
    expect(text).not.toContain('последние 10 копий');
  });
});
