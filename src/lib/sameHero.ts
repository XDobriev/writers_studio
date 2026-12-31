// «Петруша» и «Петр Андреич» — один человек? Студия находит повод спросить, отвечает автор.
// Описание: docs/features/import-heroes.md#same-hero.
import { fullNames } from '../data/shortNames';
import type { FoundHero } from './findHeroes';
import { nameWordForms, normalizeName } from './nameForms';
import { snippetAt } from './nameSuggestions';

/** Два имени, стоящие в тексте подряд: «Анна Павловна Шерер». */
interface Neighbours {
  perChapter: number[];
  /** Лучший пример — в именительном: «Пьер Безухов». */
  nominative: boolean;
  quote: string;
  mark: string;
}
/** Ключ — пара имён, а не героев: после объединения у героя остаются все его имена. */
export type NameLinks = ReadonlyMap<string, Neighbours>;

export interface SameHeroQuestion {
  /** Чаще упоминается: его имя останется на карточке. */
  into: FoundHero;
  from: FoundHero;
  /** «Анна Павловна Шерер» в тексте; без него повод — уменьшительное имя. */
  together?: { quote: string; mark: string };
}

const SLICE_MS = 30;
/** «Dantès’s» — это «Dantès», «d’Avrigny» начинается со строчной. */
const CAPITALIZED = /(?<!\p{L})(?:[dl]['’])?\p{Lu}(?:\p{L}|-|['’](?!s(?!\p{L})))*/gu;
const PATRONYMIC = /(?:[иы]ч|вна|ична|инична)$/;

const pairKey = (a: string, b: string) => [a, b].sort().join('|');
const namesOf = (hero: FoundHero) => [hero.name, ...hero.also];
const words = (name: string) => normalizeName(name).split(' ');

/** Какие из найденных имён стоят в тексте вплотную друг к другу. Порциями, чтобы страница не замирала. */
export async function linkNames(
  heroes: readonly FoundHero[], chapters: readonly string[], { signal }: { signal?: AbortSignal } = {},
): Promise<NameLinks> {
  const starts = new Map<string, { name: string; rest: Set<string>[]; plain: string[] }[]>();
  for (const name of new Set(heroes.filter((h) => !h.place).flatMap(namesOf))) {
    const plain = words(name);
    const [first, ...rest] = plain.map((w) => new Set([...nameWordForms(w), ...nameWordForms(w, { surname: true })]));
    for (const form of first) starts.set(form, [...(starts.get(form) ?? []), { name, rest, plain }]);
  }
  for (const list of starts.values()) list.sort((a, b) => b.rest.length - a.rest.length);

  const links = new Map<string, Neighbours>();
  let sliceStart = performance.now();
  for (const [chapter, text] of chapters.entries()) {
    if (performance.now() - sliceStart > SLICE_MS) {
      await new Promise<void>((resume) => setTimeout(resume, 0));
      if (signal?.aborted) throw new DOMException('Поиск имён отменён', 'AbortError');
      sliceStart = performance.now();
    }
    const tokens = Array.from(text.matchAll(CAPITALIZED), (m) => ({ word: normalizeName(m[0]), from: m.index, to: m.index + m[0].length }));
    const adjoin = (i: number) => i > 0 && i < tokens.length && /^[ \u00a0]{1,2}$/.test(text.slice(tokens[i - 1].to, tokens[i].from));
    let previous: { name: string; from: number; nominative: boolean; end: number } | null = null;
    for (let i = 0; i < tokens.length;) {
      const hit = starts.get(tokens[i].word)?.find(({ rest }) => rest.every((forms, k) => adjoin(i + k + 1) && forms.has(tokens[i + k + 1].word)));
      if (!hit) { previous = null; i++; continue; }
      const end = i + hit.rest.length + 1;
      const current = { name: hit.name, from: tokens[i].from, nominative: hit.plain.every((w, k) => w === tokens[i + k].word), end };
      // «С Пьером Наташа» — двое: у одного человека имя и фамилия в одном падеже.
      if (previous?.end === i && adjoin(i) && previous.name !== current.name && previous.nominative === current.nominative) {
        const key = pairKey(previous.name, current.name);
        const link = links.get(key) ?? { perChapter: chapters.map(() => 0), nominative: false, quote: '', mark: '' };
        link.perChapter[chapter]++;
        if (!link.quote || (current.nominative && !link.nominative)) {
          const to = tokens[end - 1].to;
          link.quote = snippetAt(text, previous.from, to - previous.from);
          link.mark = text.slice(previous.from, to);
          link.nominative = current.nominative;
        }
        links.set(key, link);
      }
      previous = current;
      i = end;
    }
  }
  return links;
}

const linksBetween = (a: FoundHero, b: FoundHero, links: NameLinks) =>
  namesOf(a).flatMap((x) => namesOf(b).flatMap((y) => {
    const link = links.get(pairKey(x, y));
    return link ? [{ x, y, link }] : [];
  }));

/** Сколько раз два имени стоят рядом: при объединении это одно упоминание, а не два. */
export function countedTwice(a: FoundHero, b: FoundHero, links: NameLinks): number[] {
  return a.perChapter.map((_, i) => linksBetween(a, b, links).reduce((n, { link }) => n + link.perChapter[i], 0));
}

export function refuse(refused: ReadonlySet<string>, { into, from }: SameHeroQuestion): Set<string> {
  return new Set([...refused, ...namesOf(into).flatMap((x) => namesOf(from).map((y) => pairKey(x, y)))]);
}

/** «Андрей» и «Николай» рядом — двое, даже если стоят в одном падеже. */
function differentGivenNames(a: FoundHero, b: FoundHero): boolean {
  const [mine, theirs] = [a, b].map((h) => namesOf(h).flatMap((name) => [...fullNames(words(name)[0])]));
  return mine.length > 0 && theirs.length > 0 && !mine.some((full) => theirs.includes(full));
}

/** «Иванович» без имени: чьё это отчество, неизвестно. */
const onlyPatronymic = (hero: FoundHero) => PATRONYMIC.test(hero.name) && !hero.name.includes(' ');

const patronymics = (hero: FoundHero) =>
  namesOf(hero).flatMap((name) => words(name).filter((w) => PATRONYMIC.test(w)).map((w) => w.slice(0, 4)));

/** У одного есть «Андреич», у другого «Дмитриевич»: это двое, и спрашивать не о чем. */
function differentFathers(a: FoundHero, b: FoundHero): boolean {
  const [mine, theirs] = [patronymics(a), patronymics(b)];
  return mine.length > 0 && theirs.length > 0 && !mine.some((p) => theirs.includes(p));
}

/** «Анна» и «Анна Сергеевна»: чаще один человек, но у Толстого Марья и Марья Дмитриевна — разные. */
const withPatronymic = (a: FoundHero, b: FoundHero) =>
  namesOf(a).some((x) => namesOf(b).some((y) => {
    const [short, full] = [words(x), words(y)].sort((p, q) => p.length - q.length);
    return short.length === 1 && full.length === 2 && short[0] === full[0] && PATRONYMIC.test(full[1]);
  }));

/** «Маша» и «Марья Ивановна». */
function shortName(a: FoundHero, b: FoundHero): boolean {
  const [mine, theirs] = [a, b].map((h) => namesOf(h).map((name) => words(name)[0]));
  if (mine.some((w) => theirs.includes(w))) return false;
  return mine.some((x) => theirs.some((y) => [...fullNames(x)].some((full) => fullNames(y).has(full))));
}

function together(a: FoundHero, b: FoundHero, links: NameLinks): Neighbours | undefined {
  return linksBetween(a, b, links).find(({ x, y, link }) => {
    // Разовое «видел Анатоля Долоховым» — случайное соседство.
    if (!link.nominative && link.perChapter.reduce((n, k) => n + k, 0) < 2) return false;
    // Фамилию семьи уже получил один из родных: «Андрей Болконский» есть, «Николай Болконский» — не он.
    const taken = (hero: FoundHero, shared: string) => namesOf(hero).some((name) => name !== shared && links.has(pairKey(name, shared)));
    return !taken(a, x) && !taken(b, y);
  })?.link;
}

/** Вопросы автору: сначала о тех, кого в книге больше. Отвеченное «разные» не повторяется. */
export function sameHeroQuestions(
  heroes: readonly FoundHero[], links: NameLinks, refused: ReadonlySet<string> = new Set(),
): SameHeroQuestion[] {
  const people = heroes.filter((h) => !h.place && !onlyPatronymic(h)).sort((a, b) => b.count - a.count);
  const questions: (SameHeroQuestion & { chapters: number })[] = [];
  people.forEach((into, i) => {
    for (const from of people.slice(i + 1)) {
      if (namesOf(into).some((x) => namesOf(from).some((y) => refused.has(pairKey(x, y)))) 
        || differentFathers(into, from) || differentGivenNames(into, from)) continue;
      const near = together(into, from, links);
      if (!near && !shortName(into, from) && !withPatronymic(into, from)) continue;
      questions.push({
        into, from,
        ...(near && { together: { quote: near.quote, mark: near.mark } }),
        chapters: into.perChapter.filter((n, k) => n && from.perChapter[k]).length,
      });
    }
  });
  return questions
    .sort((a, b) => b.from.count - a.from.count || b.chapters - a.chapters)
    .map(({ chapters: _, ...question }) => question);
}
