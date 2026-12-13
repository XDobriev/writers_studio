// Лендинг пререндерится при сборке (scripts/prerender.mjs) и лежит в #root до старта React.
// Если пререндер на экране, первая страница не должна гаснуть до нуля и проигрывать вход заново:
// браузер считает LCP по моменту, когда затухание дошло до единицы, и лучший первый кадр пропадает.
let kept = false;

// До первого рендера. index.html помечает <html class="prerender-stale">, когда предотрисованный
// лендинг из SPA-fallback не относится к текущему маршруту: его чистим, чтобы под React не было чужой
// разметки. Иначе пререндер остаётся на экране, и первая страница читает это (isPrerenderKept).
export function settlePrerender(root: Element, html: Element): void {
  if (html.classList.contains('prerender-stale')) {
    root.textContent = '';
    html.classList.remove('prerender-stale');
    kept = false;
    return;
  }
  kept = root.firstElementChild !== null;
}

// Только чтение: страница спрашивает это в рендере, а рендер может повториться (ленивое содержимое
// приостанавливается, React отбрасывает незакоммиченное дерево и строит его заново), поэтому здесь
// ничего не расходуется.
export function isPrerenderKept(): boolean {
  return kept;
}

// После коммита первой страницы: пререндера на экране больше нет. Возврат на «/» внутри сессии
// (например, из /login) входит как обычно.
export function releasePrerender(): void {
  kept = false;
}
