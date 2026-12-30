import { beforeEach, describe, expect, it, vi } from 'vitest';

const trackGoal = vi.hoisted(() => vi.fn((_name: string, _params?: unknown) => true));
vi.mock('./analytics', () => ({ trackGoal }));

let m: typeof import('./demoAnalytics');
beforeEach(async () => {
  trackGoal.mockReset().mockReturnValue(true);
  vi.resetModules(); // счёт ведётся за загрузку страницы
  m = await import('./demoAnalytics');
});
const goals = () => trackGoal.mock.calls.map(([name]) => name);

describe('события демо', () => {
  it('раздел даёт свои функции, обычный редактор — ни одной', () => {
    expect(m.featuresOf({ view: 'editor' })).toEqual([]);
    expect(m.featuresOf({ view: 'characters', tab: 'info' })).toEqual(['character']);
    expect(m.featuresOf({ view: 'characters', tab: 'relationships' })).toEqual(['relationship']);
    expect(m.featuresOf({ view: 'characters', tab: 'relationships', relationId: 'r' })).toEqual(['relationship', 'relationship_history']);
    expect(m.featuresOf({ view: 'map', locId: 'l' })).toEqual(['map', 'location']);
    expect(m.featuresOf({ view: 'timeline' })).toEqual(['timeline']);
  });

  it('просмотр страницы действием не считается', () => {
    m.startDemoVisit({ view: 'editor' });
    expect(trackGoal).not.toHaveBeenCalled();
  });

  it('повтор той же функции второй раз не уходит', () => {
    m.trackDemoFeature('map');
    m.trackDemoFeature('map');
    m.trackDemoAction();
    m.trackDemoAction();
    expect(goals()).toEqual(['demo_map_open', 'demo_first_interaction']);
  });

  it('нажатие на кнопку несёт точку входа, последнюю функцию и место кнопки', () => {
    m.startDemoVisit({ view: 'map' });
    m.startDemoVisit({ view: 'timeline' }); // смена раздела точку входа не меняет
    m.trackDemoFeature('timeline');
    m.trackDemoExit('signup', 'banner');
    m.trackDemoExit('import', 'guide');
    expect(trackGoal).toHaveBeenCalledWith('demo_signup_click', { demo: { entry: 'map', after: 'timeline', place: 'banner' } });
    expect(trackGoal).toHaveBeenLastCalledWith('demo_import_click', { demo: { entry: 'map', after: 'timeline', place: 'guide' } });
  });

  it('до согласия событие не запоминается: после «Принять» уйдёт первое же', () => {
    trackGoal.mockReturnValue(false);
    m.trackDemoAction();
    trackGoal.mockReturnValue(true);
    m.trackDemoAction();
    m.trackDemoAction();
    expect(trackGoal).toHaveBeenCalledTimes(2);
  });
});
