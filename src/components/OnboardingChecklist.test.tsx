// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OnboardingChecklist } from './OnboardingChecklist';
import type { Book } from '../lib/supabase';

vi.mock('../lib/supabase', () => ({ supabase: {} }));

const demo = { id: 'demo', words: 1500, is_sample: true } as Book;
const own = (words: number) => ({ id: 'own', words, is_sample: false }) as Book;

let root: Root | null = null;
function mount(books: Book[]) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  const checklist = createElement(OnboardingChecklist, {
    books,
    userId: 'u',
    onboardedAt: null,
    checklistDismissedAt: null,
    hasCharacter: false,
    firstExportAt: null,
    onCreateBook: () => {},
  });
  act(() => root!.render(
    createElement(QueryClientProvider, { client: new QueryClient() }, createElement(MemoryRouter, null, checklist)),
  ));
}
afterEach(() => { act(() => root?.unmount()); document.body.innerHTML = ''; });

const row = (label: string) =>
  [...document.querySelectorAll('span')].find((s) => s.textContent === label)!.parentElement!.textContent!;
const done = (label: string) => row(label).includes('✓');

describe('OnboardingChecklist', () => {
  it('демо-книга не засчитывается за свою: ни «создать книгу», ни «первые слова»', () => {
    mount([demo]);

    expect(done('Создать первую книгу')).toBe(false);
    expect(done('Написать первые слова')).toBe(false);
  });

  it('без своей книги стрелка есть только у «создать книгу»: остальным шагам некуда вести', () => {
    mount([demo]);

    expect(row('Создать первую книгу')).toContain('→');
    expect(row('Написать первые слова')).not.toContain('→');
    expect(row('Попробовать экспорт')).not.toContain('→');
  });

  it('своя книга с текстом засчитывается и при демо-книге на полке', () => {
    mount([demo, own(10)]);

    expect(done('Создать первую книгу')).toBe(true);
    expect(done('Написать первые слова')).toBe(true);
  });

  it('пустая своя книга — книга создана, слов ещё нет', () => {
    mount([demo, own(0)]);

    expect(done('Создать первую книгу')).toBe(true);
    expect(done('Написать первые слова')).toBe(false);
  });
});
