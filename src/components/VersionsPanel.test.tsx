// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

let isShared = false;
let ownPro = false;

vi.mock('../lib/useBookEntitlements', () => ({ useBookEntitlements: () => ({ isShared }) }));
vi.mock('../lib/useUserDisplay', () => ({ useUserDisplay: () => ({ isPro: ownPro }) }));
vi.mock('../lib/useVersionMutations', () => ({ useVersionMutations: () => ({ createNamed: vi.fn(), remove: vi.fn() }) }));
vi.mock('../lib/queries', () => ({
  useChapterVersions: () => ({
    isLoading: false,
    data: [{ id: 'v1', chapter_id: 'c1', user_id: 'me', word_count: 5, label: 'Из другого окна', trigger: 'manual', created_at: '2026-12-01T10:00:00Z' }],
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

beforeEach(() => { isShared = false; ownPro = false; });
afterEach(() => act(() => root?.unmount()));

describe('VersionsPanel: тариф книги', () => {
  it('своя бесплатная книга: именованные скрыты, предлагается Pro', () => {
    const text = mount(false);
    expect(text).not.toContain('Из другого окна');
    expect(text).toContain('Именованные версии и 30 дней истории — Pro');
  });

  it('чужая бесплатная книга: вместо предложения купить — тариф владельца', () => {
    isShared = true;
    const text = mount(false);
    expect(text).toContain('Хранятся последние 10 копий: действует тариф владельца книги.');
    expect(text).not.toContain('30 дней истории');
    expect(text).not.toContain('+ Сохранить текущую версию');
  });

  it('платный соавтор в бесплатной книге видит имеющиеся именованные, но новых не создаёт', () => {
    isShared = true;
    ownPro = true;
    const text = mount(false);
    expect(text).toContain('Из другого окна');
    expect(text).not.toContain('+ Сохранить текущую версию');
    expect(el.querySelector('[aria-label="Удалить версию"]')).not.toBeNull();
  });

  it('платная книга: именованные видны и создаются, предложения Pro нет', () => {
    isShared = true;
    const text = mount(true);
    expect(text).toContain('Из другого окна');
    expect(text).toContain('+ Сохранить текущую версию');
    expect(text).not.toContain('последние 10 копий');
  });
});
