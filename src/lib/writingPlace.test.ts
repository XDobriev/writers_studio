// @vitest-environment jsdom
// F-32: книга открывается на том месте, где автор остановился.
import { beforeEach, describe, expect, it } from 'vitest';
import { createNodeFromContent, getSchema } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { editorSchemaExtensions } from './editorSchema';
import { clearOfflineStore, forgetBookOnDevice } from './offlineStore';
import { capturePlace, findPlace, placeFor, readWriting, rememberCursor, rememberOwnWrite, rememberTyping } from './writingPlace';

const schema = getSchema(editorSchemaExtensions());
const doc = (html: string) => createNodeFromContent(html, schema, { slice: false }) as Node;
/** Позиция сразу после первого вхождения фразы. */
function after(d: Node, phrase: string): number {
  let found = -1;
  d.descendants((node, pos) => {
    if (found >= 0 || !node.isTextblock) return;
    const at = node.textContent.indexOf(phrase);
    if (at >= 0) found = pos + 1 + at + phrase.length;
  });
  if (found < 0) throw new Error(`нет фразы: ${phrase}`);
  return found;
}
/** Что стоит слева от найденного места. */
const left = (d: Node, pos: number | null) => (pos === null ? null : d.textBetween(0, pos, '\n').slice(-12));

const LONG = 'Дэн спустился к реке и долго смотрел на тёмную воду у переправы.';
const TEXT = `<p>${LONG}</p><p>На том берегу горел огонь, и кто-то пел.</p><p>Утром начался дождь.</p>`;

beforeEach(() => localStorage.clear());

describe('место в тексте', () => {
  const place = () => { const d = doc(TEXT); return capturePlace(d, after(d, 'горел огонь'))!; };

  it('в том же тексте — то же место', () => {
    const d = doc(TEXT);
    expect(findPlace(d, place())).toBe(after(d, 'горел огонь'));
  });

  it('текст дописали выше — место находится по словам, а не по номеру знака', () => {
    const d = doc(`<h2>Новая сцена</h2><p>Её вставил соавтор.</p>${TEXT}`);
    expect(findPlace(d, place())).toBe(after(d, 'горел огонь'));
  });

  it('фразу после курсора переписали — место держится за слова перед ним', () => {
    const d = doc(TEXT.replace(', и кто-то пел', ' и слышался смех'));
    expect(findPlace(d, place())).toBe(after(d, 'горел огонь'));
  });

  it('фразу перед курсором переписали — место держится за слова после него', () => {
    const d = doc(TEXT.replace('На том берегу горел огонь', 'За рекой мерцал костёр'));
    expect(left(d, findPlace(d, place()))).toBe('мерцал костёр'.slice(-12));
  });

  it('одинаковые строки: берётся ближайшая к прежнему месту', () => {
    const same = '<p>Он промолчал и пошёл дальше.</p>';
    const d = doc(same.repeat(9));
    const pos = after(d, 'Он промолчал') + 4 * d.child(0).nodeSize;
    expect(findPlace(d, capturePlace(d, pos)!)).toBe(pos);
  });

  it('пробел в конце абзаца при сохранении пропадает — место всё равно в конце текста', () => {
    const line = schema.nodes.paragraph.create(null, schema.text('Герой открыл дверь и '));
    const saved = capturePlace(schema.topNodeType.create(null, [line]), 1 + line.content.size)!;
    const reopened = doc('<p>Герой открыл дверь и</p>');
    expect(findPlace(reopened, saved)).toBe(1 + 'Герой открыл дверь и'.length);
  });

  it('пустой абзац в конце: место в нём', () => {
    const d = doc('<p>Утром начался дождь.</p><p></p>');
    const pos = d.content.size - 1;
    expect(findPlace(d, capturePlace(d, pos)!)).toBe(pos);
  });

  it('этих слов больше нет — null, глава откроется с начала', () => {
    expect(findPlace(doc('<p>Совсем другой текст о зимнем городе.</p>'), place())).toBeNull();
  });

  it('пустая глава и позиция между абзацами места не дают', () => {
    expect(capturePlace(doc('<p></p>'), 1)).toBeNull();
    expect(capturePlace(doc(TEXT), 0)).toBeNull();
  });
});

describe('память о месте', () => {
  const at = (words: string) => ({ before: words, after: '', offset: words.length });

  it('помнит последнее место курсора и отдельно место последнего набора', () => {
    rememberTyping('b1', 'c1', at('набирал здесь'), { c1: 10, c2: 5 });
    rememberCursor('b1', 'c2', at('посмотрел здесь'));

    expect(placeFor('b1', 'c2')).toEqual(at('посмотрел здесь'));
    expect(placeFor('b1', 'c1')).toEqual(at('набирал здесь'));
    expect(placeFor('b1', 'c3')).toBeNull();
    expect(placeFor('b2', 'c1')).toBeNull();
    expect(readWriting('b1')?.typed).toMatchObject({ key: 'c1', words: { c1: 10, c2: 5 } });
  });

  it('запись главы с этого устройства: число слов обновляется, время — только у главы, где набирали', () => {
    rememberTyping('b1', 'c1', at('набирал здесь'), { c1: 10, c2: 5 });
    rememberOwnWrite('b1', 'c2', 8, 't2');
    expect(readWriting('b1')?.typed).toMatchObject({ key: 'c1', words: { c1: 10, c2: 8 } });
    expect(readWriting('b1')?.typed?.at).toBeUndefined();
    rememberOwnWrite('b1', 'c1', 12, 't3');
    expect(readWriting('b1')?.typed).toMatchObject({ at: 't3', words: { c1: 12, c2: 8 } });
    // Дописали ещё: прежнее время держится до следующей записи, у другой главы его нет.
    rememberTyping('b1', 'c1', at('ещё'), { c1: 13, c2: 8 });
    expect(readWriting('b1')?.typed?.at).toBe('t3');
    rememberTyping('b1', 'c2', at('другая'), { c1: 13, c2: 9 });
    expect(readWriting('b1')?.typed?.at).toBeUndefined();
  });

  it('в книге на этом устройстве не набирали — запись главы следа не оставляет', () => {
    rememberOwnWrite('b1', 'c1', 12, 't1');
    expect(localStorage).toHaveLength(0);
  });

  it('выход из аккаунта стирает слова рукописи', async () => {
    rememberCursor('b1', 'c1', at('тайна'));
    await clearOfflineStore();
    expect(JSON.stringify({ ...localStorage })).not.toContain('тайна');
  });

  it('удалённая книга не оставляет своих слов, чужие места целы', async () => {
    rememberCursor('b1', 'c1', at('тайна'));
    rememberCursor('b2', 'c9', at('другая книга'));
    await forgetBookOnDevice('b1', ['c1']);
    expect(placeFor('b1', 'c1')).toBeNull();
    expect(placeFor('b2', 'c9')).toEqual(at('другая книга'));
  });

  it('испорченная запись не мешает открыть книгу', () => {
    localStorage.setItem('as-place:b1', '{"last":{"key":"c1"}}');
    expect(placeFor('b1', 'c1')).toBeNull();
    localStorage.setItem('as-place:b1', 'не json');
    expect(readWriting('b1')).toBeNull();
  });
});
