// @vitest-environment jsdom
// Список результатов поиска считает совпадения по разобранному HTML, переход — по документу
// редактора. Разбор обязан совпадать, иначе щелчок приведёт не к тому месту.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { RichEditor, type Editor } from './RichEditor';
import { findHits, htmlToDoc } from '../lib/bookSearch';

const HTML = [
  '<h2>Кот и другие</h2>',
  '<p>Рыжий ко<em>т</em> спал.<br>Кот проснулся.</p>',
  '<ul><li><p>кот раз</p><ul><li><p>кот два</p></li></ul></li></ul>',
  '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>кот дело</p></li></ul>',
  '<blockquote><p>«Кот», — сказал он про&nbsp;кота.</p></blockquote>',
  '<p>  кот   с   пробелами  </p>',
  '<pre><code>кот\nв коде</code></pre>',
  'кот без абзаца',
  '<div><span style="color: #ef4444">кот цветной</span></div>',
  '<hr>',
  '<p><img src="https://example.test/a.png" alt="кот">после картинки кот</p>',
].join('');

it('поиск по HTML и по открытому редактору даёт одни и те же совпадения', async () => {
  let editor: Editor | null = null;
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  await act(async () => {
    root.render(<RichEditor value={HTML} onChange={vi.fn()} contentKey="c1" onEditor={(e) => { editor = e; }} />);
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });

  const plain = (hits: ReturnType<typeof findHits>) => hits.map((h) => [h.before, h.match, h.after]);
  const fromHtml = findHits(htmlToDoc(HTML), 'кот');
  expect(fromHtml.length).toBeGreaterThan(8);
  expect(plain(findHits(editor!.state.doc, 'кот'))).toEqual(plain(fromHtml));
  act(() => root.unmount());
  host.remove();
});
