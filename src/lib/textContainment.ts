/**
 * `newer` содержит весь `older`: получен из него одной вставкой в одном месте (в конец,
 * в середину абзаца, новым абзацем). Тогда замена `older` на `newer` ничего не теряет.
 * Любое удаление или правка в двух местах дают false — это намеренно строгая проверка.
 */
export function containsWhole(newer: string, older: string): boolean {
  if (newer.length < older.length) return false;
  let head = 0;
  while (head < older.length && older[head] === newer[head]) head += 1;
  let tail = 0;
  while (tail < older.length - head && older[older.length - 1 - tail] === newer[newer.length - 1 - tail]) tail += 1;
  return head + tail === older.length;
}
