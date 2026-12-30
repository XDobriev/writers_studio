// Имена героев из текста рукописи: без словаря, по заглавным буквам, падежам и соседним словам.
// Всё считается в браузере порциями, чтобы страница не замирала на длинном романе.
import { isTitle } from './characterMatching';
import { nameWordForms, normalizeName } from './nameForms';
import { snippetAt } from './nameSuggestions';

export interface FoundHero {
  key: string;
  name: string;
  /** Другие написания того же имени: «Петр Андреевич» у Петра Андреича. */
  also: string[];
  /** Число упоминаний в каждой главе, в порядке глав. */
  perChapter: number[];
  count: number;
  snippet: string;
  /** Похоже на место: стоит после «в», «из», «под» и ничего не делает. */
  place: boolean;
}

const MIN_COUNT = 3;
const MAX_FOUND = 60;
/** Короче 50 мс: дольше браузер уже считает заминкой. */
const DEFAULT_SLICE_MS = 30;
const TOKENS_PER_CHECK = 500;

const TOKEN = /[А-ЯЁа-яё]+(?:-[А-ЯЁа-яё]+)*|[.!?…]+|\n|[^\s]/g;
const WORD = /^[А-ЯЁа-яё]/;
const CAPITALIZED = /^[А-ЯЁ][а-яё]/;
const SENTENCE_BREAK = /^[.!?…\n«„"“(]/;
const PAST_VERB = /(?:[аяеиыоу]л(?:а|и|ся|ась|ись)?|[шс][её]л|шла)$/;
const PATRONYMIC = /(?:[иы]ч|вна|ична|инична)$/;
const ADJECTIVE = /(?:ный|ский|цкий)$/;
/** «Симбирской» — прилагательное от «Симбирск», а не падеж слова «Симбирска». */
const FROM_CITY = /[сц]ко[йю]$/;
const BEFORE_PLACE = new Set('в во из на под до через близ около'.split(' '));
const NOT_NAMES = new Set(
  ('бог бога богу боже господь господи господа христос христа христом русский русские россия россии я вы ты он она они мы ' +
    'ваш ваша ваше вашего вашему вас вам вами его ее их им ему ей но да нет и а что как это так ну вот ах эх ох ' +
    'мой моя мне меня глава часть пролог эпилог').split(' '),
);

/**
 * Части света, страны и столицы: «спасёт Европу» по соседним словам не отличить от «спасёт Элен».
 * Это подсказка «похоже на место», а не запрет: на экране есть «это герой». Слова, которые бывают именами и фамилиями, сюда не входят.
 */
const GEOGRAPHY = new Map(
  ('европа азия африка америка австралия франция германия англия австрия италия испания португалия голландия бельгия ' +
    'швейцария швеция норвегия финляндия польша пруссия турция греция румыния болгария венгрия чехия украина белоруссия ' +
    'литва латвия эстония сибирь кавказ китай япония египет москва петербург париж')
    .split(' ').flatMap((place) => nameWordForms(place).map((form) => [form, place] as const)),
);

interface WordStat {
  shown: string;
  total: number;
  /** Не в начале предложения: там заглавная буква означает имя. */
  inside: number;
  perChapter: number[];
  nearVerb: number;
  /** Следом слово со строчной, которое слово с заглавной описывает: «Придворный календарь». */
  describes: number;
  afterPreposition: number;
  /** «На Москву» — место, «посмотрел на Ивана» — нет, поэтому «на» считается отдельно. */
  afterOn: number;
  snippet: string;
}

interface Group {
  name: string;
  also: string[];
  forms: string[];
  perChapter: number[];
  count: number;
  snippet: string;
  parts: number;
  nearVerb: number;
  afterPreposition: number;
  afterOn: number;
}

interface TextStats {
  names: Map<string, WordStat>;
  /** Сколько раз слово написано со строчной. */
  lowercase: Map<string, number>;
  pairs: Map<string, number>;
}

const isVerb = (word: string) => /^[а-яё]/.test(word) && PAST_VERB.test(word);
const capitalized = (word: string) => word[0].toUpperCase() + word.slice(1);
const bump = (map: Map<string, number>, key: string, by = 1) => map.set(key, (map.get(key) ?? 0) + by);
const sum = (numbers: readonly number[]) => numbers.reduce((a, b) => a + b, 0);

async function readTexts(chapters: readonly string[], pause: () => Promise<void>): Promise<TextStats> {
  const names = new Map<string, WordStat>();
  const lowercase = new Map<string, number>();
  const pairs = new Map<string, number>();
  let read = 0;

  for (const [chapter, text] of chapters.entries()) {
    const tokens = text.matchAll(TOKEN);
    let previous = '\n';
    let sentenceStart = true;
    let current = tokens.next();
    while (!current.done) {
      if (++read % TOKENS_PER_CHECK === 0) await pause();
      const following = tokens.next();
      const { 0: token, index } = current.value;
      const next = following.done ? '' : following.value[0];
      if (!WORD.test(token)) {
        // Тире начинает реплику после знака или абзаца, а внутри предложения — нет.
        if (SENTENCE_BREAK.test(token) || (/^[—–-]$/.test(token) && /[.!?…,:\n]/.test(previous))) sentenceStart = true;
      } else {
        const word = normalizeName(token);
        if (CAPITALIZED.test(token)) {
          let stat = names.get(word);
          if (!stat) {
            stat = { shown: token, total: 0, inside: 0, perChapter: chapters.map(() => 0), nearVerb: 0, describes: 0, afterPreposition: 0, afterOn: 0, snippet: '' };
            names.set(word, stat);
          }
          stat.total++;
          stat.perChapter[chapter]++;
          if (!sentenceStart) stat.inside++;
          if (!stat.snippet && !sentenceStart) stat.snippet = snippetAt(text, index, token.length);
          const verbNext = isVerb(next);
          const described = !verbNext && /^[а-яё]{4}/.test(next);
          if (described) stat.describes++;
          // «Читал Придворный календарь»: действует не Придворный, глагол относится к тому, что он описывает.
          if (verbNext || (isVerb(previous) && !(described && ADJECTIVE.test(word)))) stat.nearVerb++;
          if (BEFORE_PLACE.has(previous.toLowerCase())) stat.afterPreposition++;
          if (previous.toLowerCase() === 'на') stat.afterOn++;
          if (CAPITALIZED.test(next)) bump(pairs, `${word} ${normalizeName(next)}`);
        } else {
          bump(lowercase, word);
          // «Серебряный князь вошёл»: действует тот, кого так называют.
          if (CAPITALIZED.test(previous) && ADJECTIVE.test(previous) && isVerb(next)) names.get(normalizeName(previous))!.nearVerb++;
        }
        sentenceStart = false;
      }
      previous = token;
      current = following;
    }
  }
  return { names, lowercase, pairs };
}

/** «Мармеладовой» без «Мармеладова» в тексте: женская фамилия, которую всегда склоняли. */
const nominative = (word: string) => word.replace(/((?:ов|ев|ёв|ин|ын))ой$/, '$1а');

/** Падежи одного слова — одна группа. Именительным считается слово, чьи формы покрывают больше упоминаний. */
async function groupForms({ names, lowercase }: TextStats, chapterCount: number, pause: () => Promise<void>): Promise<Group[]> {
  const left = new Set<string>();
  for (const [word, stat] of names) {
    const common = (lowercase.get(word) ?? 0) * 3 > stat.total;
    if (word.length > 1 && !common && !NOT_NAMES.has(word) && !isTitle(word)) left.add(word);
  }

  const queue: { word: string; forms: string[]; total: number }[] = [];
  const measure = (forms: string[]) => sum(forms.map((f) => names.get(f)!.total));
  // «В Москве», «в Москву» без «Москва» в тексте — всё равно одно слово.
  const unseen = [...left].map((word) => GEOGRAPHY.get(word)).filter((place) => place !== undefined && !names.has(place)) as string[];
  for (const word of new Set([...left, ...unseen])) {
    await pause();
    const city = word.endsWith('а') && left.has(word.slice(0, -1));
    const forms = [...new Set([...nameWordForms(word), ...nameWordForms(word, { surname: true })])]
      .filter((f) => left.has(f) && !(city && FROM_CITY.test(f)));
    queue.push({ word, forms, total: measure(forms) });
  }
  const byWeight = (a: (typeof queue)[number], b: (typeof queue)[number]) => a.total - b.total || a.forms.length - b.forms.length;
  queue.sort(byWeight);

  const groups: Group[] = [];
  while (queue.length) {
    const best = queue.pop()!;
    if (best.total < MIN_COUNT) break;
    if (names.has(best.word) && !left.has(best.word)) continue;
    const forms = best.forms.filter((f) => left.has(f));
    if (forms.length < best.forms.length) {
      // Часть форм уже забрало другое имя: вес меньше, место в очереди другое.
      const entry = { word: best.word, forms, total: measure(forms) };
      let at = queue.length;
      while (at > 0 && byWeight(queue[at - 1], entry) > 0) at--;
      queue.splice(at, 0, entry);
      continue;
    }
    await pause();
    forms.forEach((f) => left.delete(f));
    const stats = forms.map((f) => names.get(f)!);
    const inside = sum(stats.map((s) => s.inside));
    const nearVerb = sum(stats.map((s) => s.nearVerb));
    if (inside === 0) continue;
    // «Слушай» почти всегда открывает предложение, не склоняется и ничего не делает.
    if (forms.length === 1 && nearVerb === 0 && inside / best.total < 0.3) continue;
    const group: Group = {
      name: nominative(names.get(best.word)?.shown ?? capitalized(best.word)),
      also: [],
      forms,
      perChapter: Array.from({ length: chapterCount }, (_, i) => sum(stats.map((s) => s.perChapter[i]))),
      count: best.total,
      snippet: stats.find((s) => s.snippet)!.snippet,
      parts: 1,
      nearVerb: nearVerb / best.total,
      afterPreposition: sum(stats.map((s) => s.afterPreposition)) / best.total,
      afterOn: sum(stats.map((s) => s.afterOn)) / best.total,
    };
    // «Придворный календарь»: только описывает и ничего не делает.
    const describes = sum(stats.map((s) => s.describes)) / best.total;
    if (ADJECTIVE.test(best.word) && nearVerb === 0 && (forms.length === 1 || describes > 0.8) && !isPlace(group)) continue;
    groups.push(group);
  }
  return groups;
}

/** «Марья» и «Ивановна», которые обычно стоят рядом, — одно имя. */
function joinNames(groups: Group[], pairs: Map<string, number>): Group[] {
  const owner = new Map(groups.flatMap((g) => g.forms.map((f) => [f, g] as const)));
  const together = new Map<Group, Map<Group, number>>();
  for (const [pair, times] of pairs) {
    const [first, second] = pair.split(' ').map((w) => owner.get(w));
    if (!first || !second || first === second) continue;
    const row = together.get(first) ?? new Map<Group, number>();
    together.set(first, row.set(second, (row.get(second) ?? 0) + times));
  }
  const candidates = [...together].flatMap(([first, row]) => [...row].map(([second, times]) => ({ first, second, times })));
  candidates.sort((a, b) => b.times - a.times);

  const merged = new Set<Group>();
  const extra: Group[] = [];
  for (const { first, second, times } of candidates) {
    if (merged.has(first) || merged.has(second) || second.parts > 1) continue;
    if (times < 2 || times / Math.min(first.count, second.count) < 0.4) continue;
    if (first.parts > 1) {
      if (!PATRONYMIC.test(second.name)) continue;
      const [given, patronymic] = first.name.split(' ');
      merged.add(second);
      if (patronymic.slice(0, 4) === second.name.slice(0, 4)) {
        // Андреич и Андреевич — один человек.
        first.also.push(`${given} ${second.name}`);
      } else {
        // Иван Кузмич и Иван Игнатьич — разные.
        extra.push({ ...second, name: `${given} ${second.name}`, parts: 2 });
        first.perChapter = first.perChapter.map((n, i) => Math.max(0, n - second.perChapter[i]));
        first.count = Math.max(1, first.count - second.count);
      }
      continue;
    }
    // «Семеныч Лебезятников»: отчество первым словом имени не бывает.
    if (PATRONYMIC.test(first.name)) continue;
    first.name += ` ${second.name}`;
    first.parts = 2;
    first.perChapter = first.perChapter.map((n, i) => Math.max(n, second.perChapter[i]));
    first.count = Math.max(first.count, second.count, first.count + second.count - times);
    first.nearVerb = Math.max(first.nearVerb, second.nearVerb);
    merged.add(second);
  }
  return [...groups.filter((g) => !merged.has(g)), ...extra];
}

const isPlace = ({ name, parts, nearVerb, afterPreposition, afterOn }: Group) =>
  parts === 1 && (GEOGRAPHY.has(normalizeName(name))
    ? nearVerb < 0.5
    : nearVerb < 0.35 && (afterPreposition > 0.22 || afterPreposition + afterOn > 0.6));

/** Именительный падеж места, которого в тексте могло не быть: «в Москву» — «Москва», «из Симбирска» — «Симбирск». */
function placeName({ name, forms }: Group): string {
  const known = GEOGRAPHY.get(normalizeName(name));
  if (known) return capitalized(known);
  // У «Аляски» есть «Аляску» и «Аляски», у «Симбирска» их нет.
  if (/[сц]ка$/.test(name) && !forms.some((f) => /[сц]к[иу]$/.test(f))) return name.slice(0, -1);
  return name.replace(/([бвгджзклмнпрстфхцчшщ])у$/, '$1а');
}

/** Имена по убыванию числа упоминаний, места тоже в списке. Отменённый поиск бросает AbortError. */
export async function findHeroes(
  chapters: readonly string[],
  { signal, sliceMs = DEFAULT_SLICE_MS }: { signal?: AbortSignal; sliceMs?: number } = {},
): Promise<FoundHero[]> {
  const stopIfAborted = () => { if (signal?.aborted) throw new DOMException('Поиск имён отменён', 'AbortError'); };
  let sliceStart = performance.now();
  const pause = async () => {
    if (performance.now() - sliceStart < sliceMs) return;
    await new Promise<void>((resume) => setTimeout(resume, 0));
    stopIfAborted();
    sliceStart = performance.now();
  };

  stopIfAborted();
  const stats = await readTexts(chapters, pause);
  const groups = joinNames(await groupForms(stats, chapters.length, pause), stats.pairs);
  return groups
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_FOUND)
    .map((group) => {
      const place = isPlace(group);
      const name = place ? placeName(group) : group.name;
      const { also, perChapter, count, snippet } = group;
      return { key: normalizeName(name), name, also, perChapter, count, snippet, place };
    });
}
