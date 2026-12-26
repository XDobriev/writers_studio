// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';

// Публичный конвертер `/docx-v-fb2` собирает книгу теми же модулями, что и студия,
// но база ей не нужна: иначе вместе с экспортом посетитель качал бы репозитории и офлайн-очередь студии.
vi.mock('./supabase', () => { throw new Error('модуль загрузил клиент Supabase'); });

it.each([
  ['exportFb2', () => import('./exportFb2')],
  ['exportEpub', () => import('./exportEpub')],
  ['importManuscript', () => import('./importManuscript')],
  ['importSplit', () => import('./importSplit')],
  ['importDocx', () => import('./importDocx')],
])('%s работает без клиента базы', async (_name, load) => {
  await expect(load()).resolves.toBeDefined();
});
