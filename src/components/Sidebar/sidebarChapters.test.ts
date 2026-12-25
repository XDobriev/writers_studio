// Меню без списка глав и без содержимого рисует скелетон глав. Страница, которая главы не загружает,
// обязана передать содержимое (хотя бы пустое), иначе скелетон не исчезнет никогда.
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const pages = new URL('../../pages/', import.meta.url);

it('каждая страница передаёт меню либо главы, либо содержимое', () => {
  const broken: string[] = [];
  let menus = 0;
  for (const file of readdirSync(pages).filter((f) => f.endsWith('.tsx') && !f.includes('.test.'))) {
    for (const [tag] of readFileSync(new URL(file, pages), 'utf8').matchAll(/<(?:MobileSidebarDrawer|Sidebar)\s(?:=>|[^>])*>/g)) {
      menus += 1;
      if (tag.endsWith('/>') && !tag.includes('chapters=')) broken.push(file);
    }
  }
  expect(menus).toBeGreaterThan(8);
  expect(broken).toEqual([]);
});
