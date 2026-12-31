// @vitest-environment jsdom
// F-32: открытая книга возвращает курсор туда, где автор остановился. Другая глава в той же книге — с начала
// (решение владельца 26.12.2026), вставленная сцена и переход из поиска важнее запомненного места.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Editor } from '@tiptap/react';
import { RichEditor } from './RichEditor';
import { placeFor, readWriting } from '../lib/writingPlace';
import { createWritingSession, isCursorPlaced, WritingPlaceContext, type WritingSession } from '../lib/useWritingPlace';
import { clearOfflineStore } from '../lib/offlineStore';
import { replaceKeepingCursor } from '../lib/replaceKeepingCursor';
import { SearchJumpContext, type SearchJump } from '../lib/searchJump';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ONE = '<p>Дэн спустился к реке.</p><p>На том берегу горел огонь.</p>';
const TWO = '<p>Утром начался дождь, и тропа размокла.</p>';
const words = () => ({ c1: 9, c2: 6 });

let root: Root | null = null;
beforeEach(() => localStorage.clear());
afterEach(async () => { await act(async () => root?.unmount()); root = null; vi.useRealTimers(); });

/** Страница редактора: одна сессия на открытие книги. */
function openBook(session: WritingSession | null = createWritingSession('b1', words)) {
  let editor: Editor | null = null;
  root = createRoot(document.createElement('div'));
  const show = (key: string, html: string, ready = true, onSeed?: () => void) => act(async () => {
    root!.render(
      <WritingPlaceContext.Provider value={session}>
        <RichEditor value={html} onChange={() => {}} contentKey={key} contentReady={ready} onSeed={onSeed}
          onEditor={(e) => { if (e) editor = e; }} />
      </WritingPlaceContext.Provider>,
    );
  });
  const close = async () => { await act(async () => root!.unmount()); root = null; };
  const left = () => editor!.state.doc.textBetween(0, editor!.state.selection.head, '\n').slice(-10);
  const click = (phrase: string) => act(async () => {
    let at = -1;
    editor!.state.doc.descendants((n, pos) => {
      const i = n.isTextblock ? n.textContent.indexOf(phrase) : -1;
      if (i >= 0) at = pos + 1 + i + phrase.length;
    });
    editor!.commands.setTextSelection(at);
  });
  const type = (text: string) => act(async () => { editor!.view.dispatch(editor!.state.tr.insertText(text)); });
  return { editor: () => editor!, show, close, left, click, type };
}

describe('RichEditor: возвращение к месту', () => {
  it('книгу закрыли и открыли снова — курсор там же, где писали', async () => {
    const page = openBook();
    await page.show('c1', ONE);
    await page.click('На том');
    await page.type(' дальнем');
    await page.close();

    const again = openBook();
    await again.show('c1', ONE.replace('На том', 'На том дальнем'));

    expect(again.left()).toBe('ом дальнем');
    expect(isCursorPlaced(again.editor())).toBe(true);
  });

  it('текст главы пришёл позже редактора — место ждёт текста', async () => {
    const page = openBook();
    await page.show('c1', ONE);
    await page.click('горел');
    await page.close();

    const again = openBook();
    await again.show('c1', '', false);
    await again.show('c1', ONE);

    expect(again.left()).toBe('регу горел');
  });

  it('переход в другую главу открывает её с начала, даже если место в ней помнится', async () => {
    const page = openBook();
    await page.show('c2', TWO);
    await page.click('Утром начался');
    await page.close();

    const again = openBook();
    await again.show('c1', ONE);
    await again.show('c2', TWO);

    expect(isCursorPlaced(again.editor())).toBe(false);
  });

  it('щелчок без правки запоминается как место, но не как работа над главой', async () => {
    const page = openBook();
    await page.show('c1', ONE);
    await page.type('Ночь. ');
    await page.show('c2', TWO);
    await page.click('дождь');
    await page.close();

    expect(readWriting('b1')).toMatchObject({ last: { key: 'c2' }, typed: { key: 'c1', words: words() } });
  });

  it('глава, которую только открыли, прежнее место не стирает', async () => {
    const page = openBook();
    await page.show('c1', ONE);
    await page.click('горел');
    await page.show('c2', TWO);
    await page.close();

    expect(placeFor('b1', 'c1')?.before.endsWith('горел')).toBe(true);
  });

  it('место пишется и без ухода со страницы: через секунду и при сворачивании вкладки', async () => {
    vi.useFakeTimers();
    const page = openBook();
    await page.show('c1', ONE);
    await page.click('горел');
    expect(placeFor('b1', 'c1')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(placeFor('b1', 'c1')?.before.endsWith('горел')).toBe(true);

    await page.click('На том');
    window.dispatchEvent(new Event('pagehide'));
    expect(placeFor('b1', 'c1')?.before.endsWith('На том')).toBe(true);
  });

  it('место встаёт раньше onSeed: прокрутка к вставленной сцене остаётся последней', async () => {
    const page = openBook();
    await page.show('c1', ONE);
    await page.click('горел');
    await page.close();

    const again = openBook();
    let placed = false;
    await again.show('c1', ONE, true, () => { placed = isCursorPlaced(again.editor()); });
    expect(placed).toBe(true);
  });

  it('после выхода из аккаунта закрывающийся редактор слова рукописи не возвращает', async () => {
    const page = openBook();
    await page.show('c1', ONE);
    await page.click('горел');
    await clearOfflineStore();
    await page.close();
    expect(JSON.stringify({ ...localStorage })).not.toContain('горел');
  });

  it('свободная сцена: место помнится, но «Продолжить писать» остаётся за главой', async () => {
    const page = openBook();
    await page.show('draft-s1', TWO);
    await page.type('Вечер. ');
    await page.close();
    expect(readWriting('b1')).toMatchObject({ last: { key: 'draft-s1' } });
    expect(readWriting('b1')?.typed).toBeUndefined();
  });

  it('замена по книге в открытой главе — не набор', async () => {
    const page = openBook();
    await page.show('c1', ONE);
    await page.type('Ночь. ');
    await page.close();

    const again = openBook();
    await again.show('c2', TWO);
    await act(async () => replaceKeepingCursor(again.editor(), TWO.replace('дождь', 'снег'), true));
    await again.close();
    expect(readWriting('b1')?.typed?.key).toBe('c1');
  });

  it('ушли из текста сразу после набора — обзор уже знает место', async () => {
    const page = openBook();
    await page.show('c1', ONE);
    await page.type('Ночь. ');
    await act(async () => { page.editor().view.dom.dispatchEvent(new FocusEvent('blur')); });
    expect(readWriting('b1')?.typed?.key).toBe('c1');
  });

  it('книгу открыли переходом из поиска — прежнее место не возвращается', async () => {
    const page = openBook();
    await page.show('c1', ONE);
    await page.click('На том');
    await page.close();

    const jump = { kind: 'chapter', id: 'c1', query: 'реке', nonce: 1 } as SearchJump;
    let editor: Editor | null = null;
    root = createRoot(document.createElement('div'));
    await act(async () => root!.render(
      <SearchJumpContext.Provider value={{ jump, done: () => {} }}>
        <WritingPlaceContext.Provider value={createWritingSession('b1', words)}>
          <RichEditor value={ONE} onChange={() => {}} contentKey="c1" contentReady onEditor={(e) => { if (e) editor = e; }} />
        </WritingPlaceContext.Provider>
      </SearchJumpContext.Provider>,
    ));
    expect(isCursorPlaced(editor!)).toBe(false);
  });

  it('без книги (демо) ничего не запоминает', async () => {
    const page = openBook(null);
    await page.show('c1', ONE);
    await page.type('Ночь. ');
    await page.close();
    expect(Object.keys(localStorage).filter((k) => k.startsWith('as-place:'))).toEqual([]);
  });
});
