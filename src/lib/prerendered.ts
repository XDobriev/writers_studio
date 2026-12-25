// Лендинг пререндерится при сборке (scripts/prerender.mjs) и лежит в #root до старта React.
// Первый же коммит React заменил бы его на «Загрузка…» (ждём getSession и чанк страницы), а потом
// нарисовал бы заново: на мобильной сети это секунда пустого экрана и поздний LCP. Поэтому пререндер
// переезжает в соседний слой и остаётся на экране, пока страница не смонтирована.
//
// Если пререндер был на экране, первая страница не должна гаснуть до нуля и проигрывать вход заново:
// браузер считает LCP по моменту, когда затухание дошло до единицы, и лучший первый кадр пропадает.
let kept = false;
let layer: HTMLElement | null = null;
let covered: HTMLElement | null = null;

// Высоты отложенных секций лендинга (.lnd-defer) браузер только оценивает, и у пререндера и страницы
// React они расходятся. Как только читатель что-то делает с пререндером (раньше, чем страница сдвинется),
// секции рисуются целиком в обоих, иначе после подмены он окажется в другом разделе.
const INTENT = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'scroll'];
const showAll = () => document.documentElement.classList.add('lnd-show-all');
const watch = (on: boolean) => INTENT.forEach((type) => window[on ? 'addEventListener' : 'removeEventListener'](type, showAll, { capture: true, passive: true }));

// До первого рендера. index.html помечает <html class="prerender-stale">, когда предотрисованный
// лендинг из SPA-fallback не относится к текущему маршруту: его чистим, чтобы под React не было чужой
// разметки. Иначе пререндер остаётся на экране, и первая страница читает это (isPrerenderKept).
export function settlePrerender(root: HTMLElement, html: Element): void {
  if (html.classList.contains('prerender-stale')) {
    root.textContent = '';
    html.classList.remove('prerender-stale');
    kept = false;
    return;
  }
  kept = root.firstElementChild !== null;
  if (!kept) return;
  layer = root.ownerDocument.createElement('div');
  layer.id = 'prerender';
  // Перенос узла снимает с него фокус, а в поле уже могут печатать.
  const active = root.ownerDocument.activeElement as HTMLElement | null;
  layer.append(...root.childNodes);
  root.before(layer);
  if (active && layer.contains(active)) active.focus({ preventScroll: true });
  // Не display:none: страница под слоем должна мерить свои размеры по-настоящему.
  covered = root;
  root.style.cssText = 'position:absolute;top:0;left:0;width:100%;visibility:hidden';
  watch(true);
}

// Только чтение: страница спрашивает это в рендере, а рендер может повториться (ленивое содержимое
// приостанавливается, React отбрасывает незакоммиченное дерево и строит его заново), поэтому здесь
// ничего не расходуется.
export function isPrerenderKept(): boolean {
  return kept;
}

// Набирать в поле можно ещё до React, а у страницы под слоем поле своё и пустое. Списки и переключатели не трогаем:
// в разметке пререндера нет их выбранного значения, и отличить выбор читателя не по чему.
type Field = HTMLInputElement | HTMLTextAreaElement;
const fields = (el: Element) => [...el.querySelectorAll<Field>('input, textarea')]
  .filter((f) => !['file', 'checkbox', 'radio'].includes(f.type));

function keepTyped(from: Element, to: Element): void {
  const old = fields(from);
  const own = fields(to);
  if (old.length !== own.length) return;
  const focused = old.findIndex((f) => f === f.ownerDocument.activeElement);
  const typed = old.map((f) => (f.value === f.defaultValue ? null : f.value));
  if (focused < 0 && typed.every((v) => v === null)) return;
  // После коммита React: внутри него правки нескольких полей затёрли бы друг друга.
  queueMicrotask(() => {
    own.forEach((field, i) => {
      if (typed[i] === null) return;
      // Сеттер прототипа: присвоенное напрямую React за набор не считает.
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, typed[i]);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    own[focused]?.focus({ preventScroll: true });
  });
}

// Страница (или сообщение вместо неё) смонтирована: слой убираем до отрисовки кадра. Возврат на «/»
// внутри сессии (например, из /login) входит как обычно.
export function releasePrerender(): void {
  kept = false;
  // Позицию могли восстановить без единого события.
  if (layer && window.scrollY > 0) showAll();
  watch(false);
  if (layer && covered) keepTyped(layer, covered);
  layer?.remove();
  covered?.removeAttribute('style');
  layer = null;
  covered = null;
}
