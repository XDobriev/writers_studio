import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { SidebarNav } from './SidebarNav';
import type { DemoSection } from '../../lib/demoLinks';

const STUDIO_ORDER = ['Дэшборд', 'Манускрипт', 'Персонажи', 'Хронология', 'Энциклопедия', 'Заметки', 'Структура', 'Карта мира'];

function render(path: string, demoSection?: DemoSection): string {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <SidebarNav bookId="b1" demoSection={demoSection} />
    </MemoryRouter>,
  );
}

const titles = (html: string) => [...html.matchAll(/sb-item-title"[^>]*>([^<]+)</g)].map((m) => m[1]);
const current = (html: string) =>
  [...html.matchAll(/<a[^>]*aria-current="page"[^>]*>.*?<\/a>/g)].flatMap((m) => titles(m[0]));

describe('SidebarNav в демо', () => {
  it.each([['editor', 'Манускрипт'], ['characters', 'Персонажи'], ['map', 'Карта мира'], ['timeline', 'Хронология'], ['encyclopedia', 'Энциклопедия'], ['structure', 'Структура']] as const)(
    'раздел %s подсвечен, хотя адрес страницы /demo', (section, label) => {
      expect(current(render('/demo', section))).toEqual([label]);
    });

  it('открытые разделы стоят первыми, закрытые — под подписью и с замком', () => {
    const [open, closed] = render('/demo', 'editor').split('В своей книге');
    expect(titles(open)).toEqual(['Манускрипт', 'Персонажи', 'Хронология', 'Энциклопедия', 'Структура', 'Карта мира']);
    expect(titles(closed)).toEqual(['Дэшборд', 'Заметки']);
    expect(open).not.toContain('sb-item-lock');
    expect(closed.match(/sb-item-lock/g)).toHaveLength(2);
  });
});

describe('SidebarNav в студии', () => {
  it('порядок прежний, замков и подписи нет', () => {
    const html = render('/books/b1/characters');
    expect(titles(html)).toEqual(STUDIO_ORDER);
    expect(current(html)).toEqual(['Персонажи']);
    expect(html).not.toContain('В своей книге');
    expect(html).not.toContain('sb-item-lock');
  });
});
