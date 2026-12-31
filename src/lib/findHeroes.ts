// Имена героев из текста рукописи: без словаря, по заглавным буквам, падежам и соседним словам.
// Всё считается в браузере порциями, чтобы страница не замирала на длинном романе.
import { isTitle } from './characterMatching';
import { findLatinNames } from './latinNames';
import { isEpithet, placePhrases, type Phrase } from './placePhrases';
import { fullNames } from '../data/shortNames';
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
const HER_VERB = /ла(?:сь)?$/;
const HIS_VERB = /л(?:ся)?$/;
/** «Евгений смотрит»: книга в настоящем времени. */
const PRESENT_VERB = /(?:[её]т|ит|[аяую]т)(?:ся)?$/;
const PATRONYMIC = /(?:[иы]ч|вна|ична|инична)$/;
const ADJECTIVE = /(?:ный|ский|цкий)$/;
/** То же прилагательное в любом падеже: «Бородинского сражения». Действует не оно, даже если глагол рядом. */
const DESCRIPTIVE = /(?:н|ск|цк)(?:[ыио]й|ая|ое|ую|[ыи]е|ого|ому|ом|[ыи]ми?|[ыи]х)$/;
/** Семья: «Ростовых», «Ростовым». */
const FAMILY = /((?:[оеё]в|[иы]н|[сц]к)(?:ых|ыми|ы|их|ими|ие))$/;
/** «Симбирской» — прилагательное от «Симбирск», а не падеж слова «Симбирска». */
const FROM_CITY = /[сц]ко[йю]$/;
const BEFORE_PLACE = new Set('в во из на под до через близ около'.split(' '));
/** «От Безухова», «графа Безухова», «к Безухову»: о женщине сказали бы «от Безуховой». */
const BEFORE_HIS = new Set('у от до для без из с со про за на в около возле после против мимо графа князя господина капитана майора полковника генерала доктора поручика барина'.split(' '));
const TO_HIM = new Set(['к', 'ко', 'по']);
const NOT_NAMES = new Set(
  ('бог бога богу боже господь господи господа христос христа христом русский русские россия россии я вы ты он она они мы ' +
    'ваш ваша ваше вашего вашему вас вам вами его ее их им ему ей но да нет и а что как это так ну вот ах эх ох ' +
    'мой моя мне меня глава часть пролог эпилог').split(' '),
);

/**
 * Части света, страны, столицы и большие реки: «спасёт Европу» по соседним словам не отличить от «спасёт Элен».
 * Это подсказка «похоже на место», а не запрет: на экране есть «это герой». Слова, которые бывают именами и фамилиями, сюда не входят.
 */
const GEOGRAPHY = new Map(
  ('европа азия африка америка австралия франция германия англия австрия италия испания португалия голландия бельгия ' +
    'швейцария швеция норвегия финляндия польша пруссия турция греция румыния болгария венгрия чехия украина белоруссия ' +
    'литва латвия эстония сибирь кавказ китай япония египет москва петербург париж нева волга днепр дунай женева крым')
    .split(' ').flatMap((place) => nameWordForms(place).map((form) => [form, place] as const))
    .concat(['баку', 'перу', 'тарту', 'катманду', 'женевы', 'женеве'].map((place) => [place, place.replace(/^женев.$/, 'женева')] as const)),
);

interface WordStat {
  shown: string;
  total: number;
  /** Не в начале предложения: там заглавная буква означает имя. */
  inside: number;
  perChapter: number[];
  nearVerb: number;
  /** Глагол женского рода: «Ростова вошла», а не «дом Безухова опустел». */
  nearHerVerb: number;
  /** «Безухова» и «Безухову» там, где женская фамилия стояла бы иначе. */
  his: number;
  /** Следом глагол в настоящем времени: «Евгений смотрит». */
  actsNow: number;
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
  /** Место из двух слов: признаки уже проверены. */
  place?: boolean;
  nearVerb: number;
  afterPreposition: number;
  afterOn: number;
}

interface TextStats {
  names: Map<string, WordStat>;
  /** Сколько раз слово написано со строчной. */
  lowercase: Map<string, number>;
  pairs: Map<string, number>;
  /** «Лысых Горах»: прилагательное и слово с заглавной подряд. */
  phrases: Map<string, Phrase>;
}

const isVerb = (word: string) => /^[а-яё]/.test(word) && PAST_VERB.test(word);
const capitalized = (word: string) => word[0].toUpperCase() + word.slice(1);
const bump = (map: Map<string, number>, key: string, by = 1) => map.set(key, (map.get(key) ?? 0) + by);
const sum = (numbers: readonly number[]) => numbers.reduce((a, b) => a + b, 0);

async function readTexts(chapters: readonly string[], pause: () => Promise<void>): Promise<TextStats> {
  const names = new Map<string, WordStat>();
  const lowercase = new Map<string, number>();
  const pairs = new Map<string, number>();
  const phrases = new Map<string, Phrase>();
  let read = 0;
  let previousOpens = true;

  for (const [chapter, text] of chapters.entries()) {
    const tokens = text.matchAll(TOKEN);
    let previous = '\n';
    let beforePrevious = '\n';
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
            stat = { shown: token, total: 0, inside: 0, perChapter: chapters.map(() => 0), nearVerb: 0, nearHerVerb: 0, his: 0, actsNow: 0, describes: 0, afterPreposition: 0, afterOn: 0, snippet: '' };
            names.set(word, stat);
          }
          stat.total++;
          stat.perChapter[chapter]++;
          if (!sentenceStart) stat.inside++;
          if (!stat.snippet && !sentenceStart) stat.snippet = snippetAt(text, index, token.length);
          const verbNext = isVerb(next);
          const actsNow = /^[а-яё]/.test(next) && PRESENT_VERB.test(next);
          if (actsNow) stat.actsNow++;
          const described = !verbNext && !actsNow && /^[а-яё]{4}/.test(next);
          if (described) stat.describes++;
          if ((verbNext && HER_VERB.test(next)) || (isVerb(previous) && HER_VERB.test(previous))) stat.nearHerVerb++;
          if (/[ое]ва$/.test(word) ? BEFORE_HIS.has(previous.toLowerCase()) || (isVerb(previous) && HIS_VERB.test(previous)) : /[ое]ву$/.test(word) && TO_HIM.has(previous.toLowerCase())) stat.his++;
          // «Читал Придворный календарь»: действует не Придворный, глагол относится к тому, что он описывает.
          if (verbNext || (isVerb(previous) && !(described && ADJECTIVE.test(word)))) stat.nearVerb++;
          if (BEFORE_PLACE.has(previous.toLowerCase())) stat.afterPreposition++;
          if (previous.toLowerCase() === 'на') stat.afterOn++;
          if (CAPITALIZED.test(next)) bump(pairs, `${word} ${normalizeName(next)}`);
          // «Старой Доброй Англии»: место называют последние два слова, иначе среднее считалось бы дважды.
          if (CAPITALIZED.test(previous) && isEpithet(previous) && !(CAPITALIZED.test(next) && isEpithet(token))) {
            const key = `${previous} ${token}`;
            let phrase = phrases.get(key);
            if (!phrase) {
              phrase = { first: previous, second: token, perChapter: chapters.map(() => 0), total: 0, inside: 0, afterPreposition: 0, afterOn: 0, acts: 0, snippet: '' };
              phrases.set(key, phrase);
            }
            const before = beforePrevious.toLowerCase();
            phrase.total++;
            if (!previousOpens) phrase.inside++;
            phrase.perChapter[chapter]++;
            phrase.snippet ||= snippetAt(text, index, token.length);
            if (BEFORE_PLACE.has(before) || before === 'над') phrase.afterPreposition++;
            else if (before === 'на') phrase.afterOn++;
            else if (isVerb(beforePrevious) || verbNext) phrase.acts++;
          }
        } else {
          bump(lowercase, word);
          // «Серебряный князь вошёл»: действует тот, кого так называют.
          if (CAPITALIZED.test(previous) && ADJECTIVE.test(previous) && isVerb(next)) names.get(normalizeName(previous))!.nearVerb++;
        }
        previousOpens = sentenceStart;
        sentenceStart = false;
      }
      beforePrevious = previous;
      previous = token;
      current = following;
    }
  }
  return { names, lowercase, pairs, phrases };
}

/** Места из двух слов; их слова больше не участвуют в поиске имён. */
function takePlaces({ names, pairs, phrases }: TextStats, chapterCount: number): Group[] {
  return placePhrases(phrases.values(), (word) => GEOGRAPHY.get(normalizeName(word)), MIN_COUNT).map(({ name, phrases: forms }) => {
    for (const { first, second, total, perChapter } of forms) {
      const words = [first, second].map(normalizeName);
      pairs.delete(words.join(' '));
      for (const word of words) {
        const stat = names.get(word);
        if (!stat) continue;
        stat.total -= total;
        stat.inside = Math.min(stat.inside, stat.total);
        stat.nearVerb = Math.min(stat.nearVerb, stat.total);
        stat.perChapter = stat.perChapter.map((n, i) => Math.max(0, n - perChapter[i]));
        if (stat.total <= 0) names.delete(word);
      }
    }
    return {
      name, also: [], forms: [], parts: 2, place: true, nearVerb: 0, afterPreposition: 1, afterOn: 0,
      perChapter: Array.from({ length: chapterCount }, (_, i) => sum(forms.map((f) => f.perChapter[i]))),
      count: sum(forms.map((f) => f.total)), snippet: forms[0].snippet,
    };
  });
}

/** «Мармеладовой» без «Мармеладова» в тексте: женская фамилия, которую всегда склоняли. */
const nominative = (word: string) => word.replace(/((?:ов|ев|ёв|ин|ын))ой$/, '$1а');

/** «Князя Василья» — тот же Василий, «Горькому» и «Горького» — одна фамилия, даже если «Горький» в тексте не встретился. */
const moreForms = (word: string) => {
  // Похожи на фамилию «Иванова», но склоняются как «Нева».
  if (word === 'женева' || word === 'женевьева') return [`${word.slice(0, -1)}ы`, `${word.slice(0, -1)}е`];
  if (word.length > 4 && word.endsWith('ий')) return ['ья', 'ью', 'ьем'].map((end) => word.slice(0, -2) + end);
  return /[ое]го$/.test(word) ? [`${word.slice(0, -2)}му`] : [];
};

/** Падежи одного слова — одна группа. Именительным считается слово, чьи формы покрывают больше упоминаний. */
async function groupForms({ names, lowercase, pairs }: TextStats, chapterCount: number, pause: () => Promise<void>): Promise<Group[]> {
  const left = new Set<string>();
  for (const [word, stat] of names) {
    const common = (lowercase.get(word) ?? 0) * 3 > stat.total;
    const family = word.match(FAMILY);
    if (family && names.has(word.slice(0, -family[1].length) + family[1].replace(/(?:ых|ыми|ы|их|ими|ие)$/, ''))) continue;
    if (word.length > 1 && !common && !NOT_NAMES.has(word) && !isTitle(word)) left.add(word);
  }

  const queue: { word: string; forms: string[]; total: number }[] = [];
  const measure = (forms: string[]) => sum(forms.map((f) => names.get(f)!.total));
  // «В Москве», «в Москву» без «Москва» в тексте — всё равно одно слово.
  const unseen = [...left].map((word) => GEOGRAPHY.get(word)).filter((place) => place !== undefined && !names.has(place)) as string[];
  // «Пьера Безухова»: перед фамилией мужское имя в родительном падеже.
  const afterHisName = new Map<string, number>();
  for (const [pair, times] of pairs) {
    const [first, second] = pair.split(' ');
    if (/[ое]ва$/.test(second) && (first.endsWith('а') ? names.has(first.slice(0, -1)) : first.endsWith('я') && names.has(`${first.slice(0, -1)}й`))) bump(afterHisName, second, times);
  }
  for (const word of left) {
    const surname = word.match(/^(.{2,}[ое]в)(?:а|у|ым|е)$/)?.[1];
    if (!surname || names.has(surname)) continue;
    if (left.has(`${surname}ой`)) {
      // «С Мармеладовой», «видел Мармеладову» — одна женщина.
      if (!names.has(`${surname}а`)) unseen.push(`${surname}а`);
      continue;
    }
    // «Графа Безухова» без «Безухов» в тексте. «Ростова вошла» и «Иванова пьёт чай» — женщины, «из Женевы» — не фамилия.
    const her = names.get(`${surname}а`);
    const his = (her?.his ?? 0) + (names.get(`${surname}у`)?.his ?? 0) + (afterHisName.get(`${surname}а`) ?? 0);
    if (left.has(`${surname}ым`) || !her || his > her.nearHerVerb
      || (left.has(`${surname}е`) && !left.has(`${surname}ы`) && !her.nearHerVerb && !her.actsNow)) unseen.push(surname);
  }
  // Ненайденные в конце: при равном весе именительным станет «Безухов», а не «Безухова».
  for (const word of new Set([...left, ...unseen])) {
    await pause();
    const city = word.endsWith('а') && left.has(word.slice(0, -1));
    const forms = [...new Set([...nameWordForms(word), ...nameWordForms(word, { surname: true }), ...moreForms(word)])]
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
    const actsNow = sum(stats.map((s) => s.actsNow));
    // «Горькому» и «Горького» поровну: в имени понятнее родительный.
    const whose = best.word.replace(/([ое])му$/, '$1го');
    const group: Group = {
      name: nominative(names.get(forms.includes(whose) ? whose : best.word)?.shown ?? capitalized(best.word)),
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
    const given = fullNames(best.word).size > 0;
    if (!given && ADJECTIVE.test(best.word) && nearVerb + actsNow === 0 && (forms.length === 1 || describes > 0.8) && !isPlace(group)) continue;
    if (!given && DESCRIPTIVE.test(best.word) && describes > 0.8 && group.nearVerb < 0.1 && !isPlace(group)) continue;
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
  const own: { first: Group; second: Group }[] = [];
  const extra: Group[] = [];
  for (const { first, second, times } of candidates) {
    if (merged.has(first) || merged.has(second) || second.parts > 1) continue;
    if (times < 2 || times / Math.min(first.count, second.count) < 0.4) continue;
    // Собор Василия Блаженного: Василий в книге есть и сам, а второе слово всегда в родительном и только при нём.
    if (/[ое]го$/.test(second.name) && second.forms.length === 1 && times >= second.count && !/[ая]$/.test(first.name)) { merged.add(second); continue; }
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
    if (PATRONYMIC.test(second.name) && times / first.count < 0.35) {
      // Чаще без отчества: княжна Марья и Марья Дмитриевна — разные люди.
      merged.add(second);
      const same = extra.find((g) => g.name.startsWith(`${first.name} ${second.name.slice(0, 4)}`));
      if (same) {
        same.also.push(`${first.name} ${second.name}`);
        same.count += second.count;
        same.perChapter = same.perChapter.map((n, i) => n + second.perChapter[i]);
      } else extra.push({ ...second, name: `${first.name} ${second.name}`, parts: 2 });
      own.push({ first, second });
      continue;
    }
    first.name += ` ${second.name}`;
    first.parts = 2;
    first.perChapter = first.perChapter.map((n, i) => Math.max(n, second.perChapter[i]));
    first.count = Math.max(first.count, second.count, first.count + second.count - times);
    first.nearVerb = Math.max(first.nearVerb, second.nearVerb);
    merged.add(second);
  }
  // Упоминания с отчеством принадлежат другому человеку. Вычитаются в конце: выше count решает, кого с кем соединять.
  for (const { first, second } of own) {
    first.perChapter = first.perChapter.map((n, i) => Math.max(0, n - second.perChapter[i]));
    first.count = Math.max(1, first.count - second.count);
  }
  return [...groups.filter((g) => !merged.has(g)), ...extra];
}

const isPlace = ({ name, parts, place, nearVerb, afterPreposition, afterOn }: Group) =>
  place || (parts === 1 && (GEOGRAPHY.has(normalizeName(name))
    ? nearVerb < 0.5
    : nearVerb < 0.35 && (afterPreposition > 0.22 || afterPreposition + afterOn > 0.6)));

/** Именительный падеж места, которого в тексте могло не быть: «в Москву» — «Москва», «из Симбирска» — «Симбирск». */
function placeName({ name, forms, place }: Group): string {
  if (place) return name;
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
  const places = takePlaces(stats, chapters.length);
  const groups = [...places, ...joinNames(await groupForms(stats, chapters.length, pause), stats.pairs)];
  const russian = groups.map((group) => {
    const place = isPlace(group);
    const name = place ? placeName(group) : group.name;
    const { also, perChapter, count, snippet } = group;
    return { key: normalizeName(name), name, also, perChapter, count, snippet, place };
  });
  const latin = (await findLatinNames(chapters, pause)).map((found) => ({ key: normalizeName(found.name), also: [], ...found }));
  return [...russian, ...latin].sort((a, b) => b.count - a.count).slice(0, MAX_FOUND);
}
