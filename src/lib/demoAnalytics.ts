// События демо для Метрики. Уходят только после согласия (trackGoal) и только из этих списков:
// ни текста, ни названий, ни id посетителя здесь быть не может. Открытие демо отдельной целью не шлём:
// Метрика считает его по адресу /demo. Список целей — marketing/metrics/tracking.md.
import { trackGoal } from './analytics';
import type { DemoTarget } from './demoLinks';
import type { GuideStep } from './demoGuide';

export type DemoFeature =
  | 'character' | 'relationship' | 'relationship_history' | 'map' | 'location' | 'timeline' | 'encyclopedia' | 'structure';
/** Где стояла кнопка, уводящая в свою книгу. */
export type DemoPlace = 'banner' | 'guide' | 'section' | 'closed_section';

/** Что показывает раздел, от общего к частному. Пусто — обычный редактор. */
export function featuresOf(target: DemoTarget): DemoFeature[] {
  switch (target.view) {
    case 'editor': return [];
    case 'characters':
      if (target.tab !== 'relationships') return ['character'];
      return target.relationId ? ['relationship', 'relationship_history'] : ['relationship'];
    case 'map': return target.locId ? ['map', 'location'] : ['map'];
    default: return [target.view];
  }
}

const sent = new Set<string>();
let entry: DemoFeature | 'editor' | 'chapter' | undefined;
let after: DemoFeature | 'none' = 'none';

function send(goal: string, params: { step?: GuideStep; place?: DemoPlace } = {}, once = goal) {
  if (sent.has(once)) return;
  // До согласия событие не уходит и не запоминается: после «Принять» счёт начинается с этого места.
  if (trackGoal(goal, { demo: { entry, after, ...params } })) sent.add(once);
}

/** Точка входа — первая за загрузку страницы: возврат со страницы входа её не меняет. */
export function startDemoVisit(target: DemoTarget) {
  entry ??= featuresOf(target).at(-1) ?? (target.chapterId ? 'chapter' : 'editor');
}
/** Посетитель сам что-то сделал: нажал, набрал, перешёл. Просмотр и движение мыши сюда не относятся. */
export function trackDemoAction() { send('demo_first_interaction'); }
export function trackDemoFeature(feature: DemoFeature) {
  after = feature;
  send(`demo_${feature}_open`);
}
export function trackDemoGuide(what: 'start' | 'complete' | 'dismiss') { send(`demo_onboarding_${what}`); }
export function trackDemoGuideStep(step: GuideStep) { send('demo_onboarding_step', { step }, `step:${step}`); }
/** Уход к своей книге. Каждое нажатие отдельно: важно, после какой функции и какой кнопкой. */
export function trackDemoExit(to: 'signup' | 'import', place: DemoPlace) {
  trackGoal(`demo_${to}_click`, { demo: { entry, after, place } });
}
