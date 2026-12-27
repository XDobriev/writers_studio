// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { editorSchemaExtensions } from './editorSchema';
import { isBlankChapterHtml, sanitizeChapterHtml } from './sanitizeChapter';

const parse = (html: string) => {
  const box = document.createElement('div');
  box.innerHTML = sanitizeChapterHtml(html);
  return box;
};

// Всё оформление, которое умеет редактор, в том виде, в каком он сам его сохраняет.
function editorHtml(source: string): string {
  const editor = new Editor({ extensions: editorSchemaExtensions(), content: source });
  const html = editor.getHTML();
  editor.destroy();
  return html;
}

describe('sanitizeChapterHtml', () => {
  it('сохраняет оформление редактора', () => {
    const page = parse(editorHtml(
      '<h2 style="text-align: center">Заголовок</h2>'
      + '<p style="text-align: right"><strong>ж</strong><em>к</em><u>п</u><s>з</s><sub>1</sub><sup>2</sup></p>'
      + '<p><span style="color: rgb(200, 0, 0)">цвет</span> <mark data-color="#ffee00" style="background-color: #ffee00; color: inherit">заливка</mark></p>'
      + '<p><a href="https://example.com/">ссылка</a><br>строка</p>'
      + '<ol start="3"><li><p>пункт</p></li></ol><blockquote><p>цитата</p></blockquote><hr><pre><code>код</code></pre>'
      + '<img src="https://example.com/a.png" alt="карта">',
    ));

    expect(page.querySelector('h2')?.style.textAlign).toBe('center');
    expect(page.querySelector('p')?.style.textAlign).toBe('right');
    for (const tag of ['strong', 'em', 'u', 's', 'sub', 'sup', 'br', 'blockquote', 'hr', 'pre', 'code']) {
      expect(page.querySelector(tag), tag).not.toBeNull();
    }
    expect(page.querySelector('span')?.style.color).toBe('rgb(200, 0, 0)');
    expect(page.querySelector('mark')?.style.backgroundColor).toBe('rgb(255, 238, 0)');
    expect(page.querySelector('a')?.getAttribute('href')).toBe('https://example.com/');
    expect(page.querySelector('ol')?.getAttribute('start')).toBe('3');
    expect(page.querySelector('img')?.getAttribute('alt')).toBe('карта');
  });

  it('показывает отметки списка задач без возможности нажать', () => {
    const page = parse(editorHtml(
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>сделано</p></li></ul>',
    ));

    expect(page.querySelector('ul')?.getAttribute('data-type')).toBe('taskList');
    const box = page.querySelector('input');
    expect(box?.checked).toBe(true);
    expect(box?.disabled).toBe(true);
    expect(page.textContent).toContain('сделано');
  });

  it('оставляет от разметки вне редактора только текст', () => {
    const page = parse(
      '<style>body{display:none}</style>'
      + '<form action="https://example.com/"><input type="password"><input type="text"><button>Кнопка</button>'
      + '<textarea></textarea><select><option>x</option></select><p>текст</p></form>'
      + '<div class="dialog-backdrop" id="root" style="position: fixed; inset: 0; z-index: 9999; color: red">слой</div>',
    );

    expect(page.querySelector('style, form, input, button, textarea, select')).toBeNull();
    expect(page.innerHTML).not.toContain('display:none');
    const layer = page.querySelector('div');
    expect(layer?.hasAttribute('class')).toBe(false);
    expect(layer?.hasAttribute('id')).toBe(false);
    expect(layer?.getAttribute('style')).toBe('color: red;');
    expect(page.textContent).toContain('текст');
  });

  it('не выполняет скрипты', () => {
    const page = parse('<p onclick="x()">а</p><a href="javascript:x()">б</a><img src="x" onerror="x()">');

    expect(page.innerHTML).not.toMatch(/onclick|onerror|javascript:/);
  });
});

describe('isBlankChapterHtml', () => {
  it.each(['', '<p></p>', '<p><br></p><p>  </p>', '<p>\u00a0</p>'])('%j — читать нечего', (html) => {
    expect(isBlankChapterHtml(sanitizeChapterHtml(html))).toBe(true);
  });
  it.each(['<p>А</p>', '<p>…</p>', '<img src="https://example.com/a.png">', '<hr>'])('%j — есть что показать', (html) => {
    expect(isBlankChapterHtml(sanitizeChapterHtml(html))).toBe(false);
  });
});
