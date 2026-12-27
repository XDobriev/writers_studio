import { describe, expect, it } from 'vitest';
import {
  createTextStates, forgetServerText, holdServerText, lineageOf, mergeQueued, ownSentText,
  resumeFromQueue, setServerText, showText, startSend, takeFromQueue, UNKNOWN_BASE, type TextState,
} from './textState';
import type { OutboxItem, TextAuthor } from './offlineStore';

const text = (over: Partial<TextState> = {}): TextState => ({ typed: false, ...over });
const me: TextAuthor = { writer: 'я', seen: 'видел' };
const queued = (content: string, over: object = {}): OutboxItem => ({
  id: 'draft:1', kind: 'draft_update', entityId: '1', bookId: 'b', patch: { content },
  baseUpdatedAt: 't1', baseContent: 'было', sentContent: 'ушло', queuedAt: 1, writer: 'другая', ...over,
}) as OutboxItem;

describe('состояние текста', () => {
  it('запись одна на id и меняется на месте: отправка держит на неё ссылку', () => {
    const states = createTextStates();
    const held = states.of('1');
    setServerText(held, 't1', 'текст');
    forgetServerText(states.of('1'));
    expect(states.of('1')).toBe(held);
    expect(held.base).toBeUndefined();
    expect([...states.all()]).toHaveLength(1);
  });

  it('подставленный извне текст начинает новую цепочку правок', () => {
    const t = text();
    const { writer } = lineageOf(t);
    showText(t, 'новый');
    expect(t.shown).toBe('новый');
    expect(t.lineage).toEqual({ writer: expect.any(String), seen: 'новый' });
    expect(lineageOf(t).writer).not.toBe(writer);
  });

  it('забыть сервер — не забыть, что стоит в редакторе и что набрано', () => {
    const t = text({ typed: true, shown: 'экран', base: 't1', known: 'сервер', sent: 'ушло' });
    lineageOf(t);
    forgetServerText(t);
    expect(t).toEqual({ typed: true, shown: 'экран' });
  });

  it('отложенные сведения возвращаются вместе с неподтверждённой отправкой', () => {
    const t = text({ base: 't1', known: 'сервер', sent: 'ушло' });
    const restore = holdServerText(t);
    forgetServerText(t);
    restore();
    expect(t).toEqual({ typed: false, base: 't1', known: 'сервер', sent: 'ушло' });
  });

  it('запись очереди без текста сервера стирает прежнее знание о нём', () => {
    const t = text({ base: 't2', known: 'чужое' });
    resumeFromQueue(t, { baseUpdatedAt: 't1', baseContent: null });
    expect(t).toEqual({ typed: false, base: 't1' });
  });
});

describe('подтверждение отправки', () => {
  it('свой текст двигает точку отсчёта', () => {
    const t = text({ typed: true, shown: 'моё', base: 't1', known: 'было', sent: 'моё' });
    startSend(t).confirm('моё', 't2');
    expect(t).toMatchObject({ base: 't2', known: 'моё' });
    expect(t.sent).toBeUndefined();
  });

  it('текст другой вкладки отсчёт не двигает: здесь показан прежний', () => {
    const t = text({ shown: 'прежний', base: 't1', known: 'прежний' });
    const send = startSend(t);
    expect(send.behind('из другой вкладки')).toBe(true);
    send.confirm('из другой вкладки', 't2');
    expect(t).toMatchObject({ base: 't1', known: 'прежний' });
  });

  it('без отсчёта (создано без сети) ставится заведомо старый', () => {
    const t = text({ shown: 'прежний' });
    startSend(t).confirm('из другой вкладки', 't2');
    expect(t).toMatchObject({ base: UNKNOWN_BASE, known: 'прежний' });
  });

  it('отсчёт, появившийся во время запроса, не годится: его взяли из кэша', () => {
    const t = text({ shown: 'прежний' });
    const send = startSend(t);
    t.base = 't2';
    t.known = 'из другой вкладки';
    send.confirm('из другой вкладки', 't2');
    expect(t).toMatchObject({ base: UNKNOWN_BASE, known: 'прежний' });
  });

  it('набранное, пока шёл запрос, к отправленному не относится', () => {
    const t = text({ shown: 'прежний', base: 't1', known: 'прежний' });
    const send = startSend(t);
    t.typed = true;
    t.shown = 'из другой вкладки';
    send.confirm('из другой вкладки', 't2');
    expect(t.base).toBe('t1');
  });
});

describe('чья прежняя отправка', () => {
  it('своя — из памяти вкладки', () => {
    expect(ownSentText(text({ sent: 'моё' }), queued('х'), 'х', me)).toBe('моё');
  });
  it('из записи — когда уходит ровно её текст', () => {
    expect(ownSentText(text(), queued('х'), 'х', me)).toBe('ушло');
  });
  it('в записи невиденный чужой текст — не своя', () => {
    expect(ownSentText(text(), queued('чужое'), 'моё', me)).toBeNull();
  });
  it('в записи только виденное — своя', () => {
    expect(ownSentText(text(), queued('видел'), 'моё', me)).toBe('ушло');
  });
  it('в очереди не правка', () => {
    expect(ownSentText(text(), null, 'моё', me)).toBeNull();
  });
});

describe('чей отсчёт у правки из очереди', () => {
  type P = { content?: string; words?: number; title?: string };
  const item = (patch: P) => ({ patch, baseUpdatedAt: 't1', baseContent: 'было' });
  const baseAfter = (over: Partial<TextState>, patch: P, waiting?: P) => {
    const t = text({ base: 'здешний', known: 'здешний', ...over });
    takeFromQueue(t, item(patch), waiting);
    return t.base;
  };

  it('текст берётся вместе с его отсчётом, даже если здесь ждёт своя правка', () => {
    expect(baseAfter({ shown: 'показан' }, { content: 'из очереди' }, { title: 'Т' })).toBe('t1');
  });
  it('уходит набранное здесь — отсчёт здешний', () => {
    expect(baseAfter({ typed: true, shown: 'моё' }, { content: 'из очереди' }, { content: 'моё' })).toBe('здешний');
  });
  it('в записи одно название, а показан другой текст — отсчёт здешний', () => {
    expect(baseAfter({ shown: 'показан' }, { title: 'Т' })).toBe('здешний');
  });
  it('в записи одно название о показанном тексте — отсчёт записи', () => {
    expect(baseAfter({ shown: 'было' }, { title: 'Т' })).toBe('t1');
  });
  it('редактор ещё пуст — отсчёт записи', () => {
    expect(baseAfter({}, { title: 'Т' })).toBe('t1');
  });
});

describe('запись очереди и ожидающая правка', () => {
  it('набранное здесь новее записи', () => {
    expect(mergeQueued(text({ typed: true }), { content: 'запись', words: 1, title: 'Т' }, { content: 'набрано', words: 2, title: 'Т' }))
      .toEqual({ content: 'набрано', words: 2, title: 'Т' });
  });
  it('не набранный здесь текст берётся из записи, остальные поля — из правки', () => {
    expect(mergeQueued(text(), { content: 'запись', words: 1, title: 'старое' }, { content: 'копия', words: 9, title: 'новое' }))
      .toEqual({ content: 'запись', words: 1, title: 'новое' });
  });
  it('запись без текста набранного не трогает', () => {
    expect(mergeQueued<{ content?: string; words?: number; title?: string }>(text(), { title: 'Т' }, { content: 'копия' }))
      .toEqual({ title: 'Т', content: 'копия' });
  });
});
