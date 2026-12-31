// @vitest-environment jsdom
// Участники и место события (F-18): выбор, снятие без потери остального, переходы туда и обратно.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { TimelineEvent } from '../lib/timeline';

const store = vi.hoisted(() => ({ events: undefined as TimelineEvent[] | undefined }));
vi.mock('../lib/queries', () => ({ useTimelineEvents: () => ({ data: store.events }) }));

import { EventLinks, eventLinksLabel } from './EventLinks';
import { LinkedEvents } from './LinkedEvents';

const people = [{ id: 'iney', name: 'Иней' }, { id: 'leto', name: 'Лето' }, { id: 'sten', name: 'Стен' }];
const places = [{ id: 'korna', name: 'Корна' }];
const event = (patch: Partial<TimelineEvent> = {}): TimelineEvent => ({
  id: 'e1', book_id: 'b1', user_id: 'u1', era: 'Весна 825', title: 'Встреча', description: '', type: 'plot', position: 0,
  chapter_id: null, character_ids: [], location_id: null, created_at: '', updated_at: '', ...patch,
});

let host: HTMLElement;
let root: Root;
beforeEach(() => { host = document.body.appendChild(document.createElement('div')); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const render = (ui: ReactElement) => act(() => root.render(<MemoryRouter>{ui}</MemoryRouter>));
const choose = (label: string, value: string) => act(() => {
  const select = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
});
const hrefs = () => [...host.querySelectorAll('a')].map((a) => a.getAttribute('href'));

describe('связи события', () => {
  it('двое, добавленные подряд, оба остаются, даже если первый ещё не записан', () => {
    const onChange = vi.fn();
    render(<EventLinks event={event()} people={people} places={places} onChange={onChange} />);
    choose('Добавить участника', 'leto');
    choose('Добавить участника', 'iney');
    expect(onChange.mock.calls.map(([patch]) => patch)).toEqual([{ character_ids: ['leto'] }, { character_ids: ['leto', 'iney'] }]);
    expect([...host.querySelectorAll('.tl-person a')].map((a) => a.textContent)).toEqual(['Лето', 'Иней']);
  });

  it('снятие участника не трогает остальных и того, кого здесь ещё не знают; фокус не пропадает', () => {
    const onChange = vi.fn();
    render(<EventLinks event={event({ character_ids: ['iney', 'unknown', 'leto'] })} people={people} places={places} onChange={onChange} />);
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Убрать из события: Иней"]')!.click());
    expect(onChange).toHaveBeenCalledWith({ character_ids: ['unknown', 'leto'] });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Добавить участника');
  });

  it('стрелка и буква на закрытом списке открывают его, а не добавляют первого попавшегося', () => {
    const showPicker = vi.fn();
    render(<EventLinks event={event()} people={people} places={places} onChange={() => {}} />);
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="Добавить участника"]')!;
    select.showPicker = showPicker;
    const press = (key: string, init = {}) => {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      act(() => { select.dispatchEvent(e); });
      return e.defaultPrevented;
    };
    expect(['ArrowDown', 'л', 'End'].map((key) => press(key))).toEqual([true, true, true]);
    expect(showPicker).toHaveBeenCalledTimes(3);
    expect([press('Tab'), press('Enter'), press('s', { ctrlKey: true }), press('ArrowDown', { altKey: true })]).toEqual([false, false, false, false]);
  });

  it('место выбирается и снимается', () => {
    const onChange = vi.fn();
    render(<EventLinks event={event({ location_id: 'korna' })} people={people} places={places} onChange={onChange} />);
    choose('Место', '');
    choose('Место', 'korna');
    expect(onChange.mock.calls.map(([patch]) => patch)).toEqual([{ location_id: null }, { location_id: 'korna' }]);
  });

  it('из события открываются герой, глава и место; удалённое место ссылкой не становится', () => {
    render(<EventLinks event={event({ chapter_id: 'c1', character_ids: ['iney'], location_id: 'korna' })} people={people} places={places} onChange={() => {}} />);
    expect(hrefs()).toEqual(['/books/b1/characters?char=iney', '/books/b1/editor?chapter=c1', '/books/b1/map?loc=korna']);
    render(<EventLinks event={event({ location_id: 'gone' })} people={people} places={places} onChange={() => {}} />);
    expect(hrefs()).toEqual([]);
    render(<EventLinks event={event({ location_id: 'korna' })} people={people} places={[{ ...places[0], x: null }]} onChange={() => {}} />);
    expect(hrefs()).toEqual([]);
  });

  it('событие из кэша прежней версии, без новых полей, открывается', () => {
    const old = event();
    delete (old as Partial<TimelineEvent>).character_ids;
    delete (old as Partial<TimelineEvent>).location_id;
    render(<EventLinks event={old} people={people} places={places} onChange={() => {}} />);
    expect(host.querySelectorAll('.tl-person')).toHaveLength(0);
    expect(eventLinksLabel(old, people, places)).toBe('');
  });

  it('подпись для чтения', () => {
    expect(eventLinksLabel(event({ character_ids: ['leto', 'gone', 'iney'], location_id: 'korna' }), people, places)).toBe('Лето, Иней · Корна');
  });
});

describe('события героя и места', () => {
  it('общее событие видно у обоих героев и у места, это одна запись', () => {
    store.events = [event({ character_ids: ['iney', 'leto'], location_id: 'korna' }), event({ id: 'e2', title: '', era: '' })];
    for (const of of [{ characterId: 'iney' }, { characterId: 'leto' }, { locationId: 'korna' }]) {
      render(<LinkedEvents bookId="b1" {...of} />);
      expect(hrefs()).toEqual(['/books/b1/timeline?event=e1']);
    }
  });

  it('нет событий или они ещё не пришли — раздела нет', () => {
    store.events = [event()];
    render(<LinkedEvents bookId="b1" characterId="iney" />);
    expect(host.textContent).toBe('');
    store.events = undefined;
    render(<LinkedEvents bookId="b1" characterId="sten" />);
    expect(host.textContent).toBe('');
  });
});
