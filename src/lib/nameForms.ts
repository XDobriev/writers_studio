/**
 * Падежные формы слова из имени (нижний регистр, ё→е).
 * Окончания нарочно объединяют несколько типов склонения: лишняя несуществующая форма безвредна
 * (сравнение идёт буква в букву), а пропущенная теряет упоминание.
 */

export const normalizeName = (s: string) => s.toLowerCase().replace(/ё/g, 'е');

const HUSHING = /[жчшщц]$/;
const VELAR_OR_HUSHING = /[гкхжчшщ]$/;
const FLEETING_VOWEL: Record<string, string> = { лев: 'льв', павел: 'павл' };

function caseForms(word: string, surname: boolean): string[] {
  if (word.length < 2 || !/^[а-я]+$/.test(word)) return [];
  const long = word.length >= 5;
  const base = word.slice(0, -1);
  const add = (stem: string, ...endings: string[]) => endings.map((e) => stem + e);

  // «-ина» бывает и именем («Марина»), поэтому фамилией считается только не первое слово.
  if (long && (/(ова|ева)$/.test(word) || (surname && /(ина|ына)$/.test(word)))) {
    return add(base, 'ой', 'у', 'ою');
  }
  if (word.endsWith('ия')) return add(base, 'и', 'ю', 'ей', 'ею');
  if (word.endsWith('я')) {
    const forms = add(base, 'и', 'е', 'ю', 'ей', 'ею');
    return long && /(ая|яя)$/.test(word)
      ? [...forms, ...add(word.slice(0, -2), 'ой', 'ою', 'ую', 'ей', 'юю')]
      : forms;
  }
  if (word.endsWith('а')) {
    const forms = add(base, VELAR_OR_HUSHING.test(base) ? 'и' : 'ы', 'е', 'у', 'ой', 'ою');
    return HUSHING.test(base) ? [...forms, ...add(base, 'ей', 'ею')] : forms;
  }
  if (word.endsWith('й')) {
    const forms = add(base, 'я', 'ю', 'ем', 'е', ...(base.endsWith('и') ? ['и'] : []));
    return long && /(ий|ый|ой)$/.test(word)
      ? [...forms, ...add(word.slice(0, -2), 'ого', 'ому', 'ым', 'им', 'ом', 'его', 'ему', 'ем')]
      : forms;
  }
  if (word.endsWith('ь')) return add(base, 'я', 'ю', 'ем', 'е', 'и', 'ью');
  if (/[аеиоуыэю]$/.test(word)) return [];

  const stem = FLEETING_VOWEL[word] ?? word;
  if (long && /(ов|ев)$/.test(word)) return add(stem, 'а', 'у', 'ым', 'е');
  const forms = add(stem, 'а', 'у', 'ом', 'е');
  if (long && /(ин|ын)$/.test(word)) return [...forms, `${stem}ым`];
  return HUSHING.test(stem) ? [...forms, `${stem}ем`] : forms;
}

/** Все формы слова, начиная с именительного. У двойного имени («Жан-Жак») склоняется последняя часть. */
export function nameWordForms(word: string, { surname = false } = {}): string[] {
  const normalized = normalizeName(word);
  const cut = normalized.lastIndexOf('-') + 1;
  const head = normalized.slice(0, cut);
  const tail = normalized.slice(cut);
  return [...new Set([tail, ...caseForms(tail, surname)])].map((form) => head + form);
}

/**
 * Формы слова из названия места. Только целые формы: основа с произвольным хвостом находила
 * «Деревню» в «деревьях». Сверх падежей имени — средний род, множественное число и беглая гласная.
 */
export function placeWordForms(word: string): string[] {
  const normalized = normalizeName(word);
  const cut = normalized.lastIndexOf('-') + 1;
  const head = normalized.slice(0, cut);
  const tail = normalized.slice(cut);
  const base = tail.slice(0, -1);
  const add = (stem: string, ...endings: string[]) => endings.map((e) => head + stem + e);
  const forms = nameWordForms(normalized);
  if (!/^[а-я]{3,}$/.test(tail)) return forms;

  if (/(ое|ее)$/.test(tail)) {
    return [...forms, ...add(tail.slice(0, -2), 'ого', 'ому', 'ым', 'им', 'ом', 'его', 'ему', 'ем')];
  }
  if (tail.endsWith('о')) return [...forms, ...add(base, 'а', 'у', 'ом', 'е', 'ым')];
  if (tail.endsWith('е')) {
    // «-ые/-ие» — и прилагательное во множественном («Синие» горы), и средний род («Поместие»).
    const plural = /(ые|ие)$/.test(tail) ? add(tail.slice(0, -2), 'ых', 'ым', 'ыми', 'их', 'им', 'ими') : [];
    return [...forms, ...plural, ...add(base, 'я', 'ю', 'а', 'у', 'ем', 'е', 'и')];
  }
  if (/[ыи]$/.test(tail)) {
    return [...forms, ...add(base, '', 'ам', 'ами', 'ах', 'ов', 'ей', 'ев', 'ям', 'ями', 'ях')];
  }
  if (/(ова|ева)$/.test(tail)) return [...forms, ...add(base, 'ы', 'е')];
  if (/(ок|ек|ец)$/.test(tail)) {
    return [...forms, ...add(tail.slice(0, -2) + tail.slice(-1), 'а', 'у', 'ом', 'ем', 'е')];
  }
  return forms;
}

// Беглая гласная без общего правила («год» → «где» и «вес» → «все» сделали бы его опасным).
const FLEETING_STEMS: Record<string, string> = Object.fromEntries(
  ('день:дн пень:пн камень:камн корень:корн парень:парн ливень:ливн ремень:ремн перстень:перстн плетень:плетн ' +
    'огонь:огн уголь:угл угорь:угр ноготь:ногт коготь:когт локоть:локт церковь:церкв любовь:любв ложь:лж рожь:рж ' +
    'угол:угл узел:узл орел:орл осел:осл котел:котл козел:козл дятел:дятл щегол:щегл чехол:чехл пепел:пепл посол:посл ' +
    'костер:костр ковер:ковр ветер:ветр шатер:шатр бугор:бугр багор:багр бубен:бубн молебен:молебн хребет:хребт ' +
    'пес:пс лев:льв лед:льд сон:сн рот:рт лоб:лб мох:мх ров:рв шов:шв заем:займ наем:найм заяц:зайц ' +
    'замысел:замысл вымысел:вымысл умысел:умысл промысел:промысл улей:уль ручей:ручь воробей:воробь ' +
    'соловей:соловь муравей:муравь').split(' ').map((pair) => pair.split(':')),
);

const INDECLINABLE = new Set(
  ('метро пальто кино радио фото видео депо бюро авто казино досье кафе шоссе купе пианино ателье меню такси ' +
    'жюри интервью рагу кофе фойе резюме портмоне кашне манто домино лото').split(' '),
);
const MYA_NOUNS = new Set('время имя знамя пламя семя племя бремя темя вымя стремя'.split(' '));

const MASCULINE = ['', 'а', 'у', 'ом', 'ем', 'е', 'ы', 'и', 'ов', 'ев', 'ей', 'ам', 'ами', 'ах'];
const SOFT = ['я', 'ю', 'ем', 'е', 'и', 'ев', 'ей', 'ям', 'ями', 'ях'];
const ADJECTIVE = ['ого', 'ому', 'ым', 'им', 'ом', 'его', 'ему', 'ем', 'ые', 'ие', 'ых', 'их', 'ыми', 'ими'];

/** «Дни» → «день», «сны» → «сон»: из множественного обратно к слову с беглой гласной. */
const fullForms = (stem: string) => Object.keys(FLEETING_STEMS).filter((word) => FLEETING_STEMS[word] === stem);

/**
 * Родительный множественного без окончания: «улик», «папок», «башен», «кухонь», «писем».
 * Беглая гласная зависит от слова: все варианты подряд дают чужие слова («метла» → «метель», «дно» → «день»).
 */
function bareForms(word: string): string[] {
  const stem = word.slice(0, -1);
  const soft = /[яи]$/.test(word);
  const plural = /[ыи]$/.test(word);
  const last = stem.slice(-1);
  const head = stem.slice(0, -1).replace(/[ьй]$/, '');
  const softened = /[ьй].$/.test(stem);
  // «Песня» → «песен», а не «песн»; «поле» → «полей», а не «пол».
  const plain = word.endsWith('я') || (word.endsWith('е') && !/[жчшщц]$/.test(stem)) ? [] : [stem];
  const back = plural ? fullForms(stem) : [];
  if (!/[аеиоуыэюя]/.test(head) || !(softened || /[бвгджзклмнпрстфхцчшщ]$/.test(head))) return [...plain, ...back];

  if (last === 'к') {
    // «Банка» → «банок», а не «банк»; но «волки» → «волк» и «войско» → «войск».
    const kept = plural || (!softened && head.endsWith('с')) ? plain : [];
    return [...kept, ...back, `${head}${softened || HUSHING.test(head) ? 'е' : 'о'}к`];
  }
  if (last === 'н') {
    if (!softened && head.endsWith('л')) return [...plain, ...back];
    const soften = /(деревн|ышн)$/.test(stem) ? [`${head}ень`] : /кухн$/.test(stem) ? [`${head}онь`] : [];
    return [...plain, ...back, `${head}ен`, ...(VELAR_OR_HUSHING.test(head) ? [`${head}он`] : []), ...soften];
  }
  if (last === 'л') return [...plain, ...back, ...(soft ? [`${head}ель`] : [`${head}ел`, `${head}ол`])];
  if (last === 'ц' || (softened && last === 'б') || /(тюрьм|письм|тесьм)$/.test(stem)) return [...plain, ...back, `${head}е${last}`];
  return [...plain, ...back];
}

// Существительные, похожие на прилагательные: «стая» → «стих», «строй» → «строго» — чужие слова.
const NOT_ADJECTIVE = new Set(
  ('стая свая бой вой гной зной крой слой строй настрой покой герой прибой отбой перебой запой застой устой ' +
    'удой убой забой изгой ковбой конвой водопой').split(' '),
);

/**
 * Служебные и самые частые слова. Как форма другого слова они почти всегда ошибка: «посол» → «после»,
 * «тема» → «тем», «пот» → «потом». Само название автора из них состоять может.
 */
const COMMON_WORDS = new Set(
  ('без был была были было быть вам вами вас ваш ведь весь вот все всего всей всем всему всех всею всю вся где да даже даром для его ее ей ' +
    'если есть еще ею из или им ими их как кем ко когда кого ком кому кто куда ли либо лишь меня между мне мной мое моего моей моем ' +
    'моему моею моим моими моих мой мою моя мои над нам нами нас наш не него нее ней нем нему нет ни ним ними них но ну об один одна ' +
    'одно одного одной он она они оно от перед по под пока порой после потом почти при про против раз рядом сам сама сами само самой ' +
    'самом самому свое своего своей своем своему своею своим своими своих свой свою своя свои себе себя собой со строго та так такая ' +
    'такие такой такое там твое твоей твоем твой твоя твои тебе тебя тем теми тех то тобой тогда того той только том тому тот тою ту ' +
    'тут ты уж уже чего чем чему через что чтобы эта эти этим этих это этого этой этом этому этот эту').split(' '),
);

function commonForms(word: string): string[] {
  const add = (stem: string, endings: string[]) => endings.map((e) => stem + e);
  const base = word.slice(0, -1);
  if (INDECLINABLE.has(word)) return [];
  if (MYA_NOUNS.has(word)) return add(`${base}ен`, ['', 'и', 'ем', 'а', 'ам', 'ами', 'ах']);

  const fleeting = FLEETING_STEMS[word];
  const irregular = !fleeting ? [] : [...add(fleeting, /[ьй]$/.test(word) ? SOFT : MASCULINE.slice(1))];
  // «Поле» → «поля», а «пола» — уже другое слово; твёрдые окончания только у «сердца», «училища».
  const softE = word.endsWith('е') && !/[жчшщц]е$/.test(word);
  const forms = [...placeWordForms(word), ...irregular].filter((form) => !softE || (form !== `${base}а` && form !== `${base}у`));

  if (/(ый|ий|ой|ая|яя|ое|ее)$/.test(word) && word.length >= 4 && !NOT_ADJECTIVE.has(word)) {
    forms.push(...add(word.slice(0, -2), /[ая]я$/.test(word) ? ['ой', 'ей', 'ую', 'юю', ...ADJECTIVE.slice(8)] : ADJECTIVE));
  }
  if (/[ьй]$/.test(word)) {
    // После шипящей множественное — на «а»: «ночами».
    return [...forms, ...add(base, SOFT), ...(HUSHING.test(base) ? add(base, ['ам', 'ами', 'ах']) : [])];
  }
  if (/[аое]$/.test(word)) {
    const plural = VELAR_OR_HUSHING.test(base) ? ['и'] : ['ы'];
    const hard = softE ? ['ем'] : word.endsWith('е') ? ['а', 'у', 'ем', 'ам', 'ами', 'ах'] : ['ам', 'ами', 'ах', ...(word.endsWith('а') ? plural : [])];
    if (/[иь]е$/.test(word)) return [...forms, ...add(base, ['ям', 'ями', 'ях']), `${word.slice(0, -2)}ий`];
    if (word.endsWith('е')) forms.push(...add(base, ['ей', 'ям', 'ями', 'ях']));
    return [...forms, ...add(base, hard), ...bareForms(word)];
  }
  if (word.endsWith('я')) {
    forms.push(...add(base, ['ям', 'ями', 'ях']));
    if (base.endsWith('ь')) return [...forms, `${base.slice(0, -1)}ей`, `${base.slice(0, -1)}ий`];
    return /[аеиоуыэю]$/.test(base) ? [...forms, `${base}й`] : [...forms, `${base}ь`, ...bareForms(word)];
  }
  if (/[ыи]$/.test(word)) return [...forms, ...bareForms(word)];
  if (/[уэю]$/.test(word)) return forms;

  // Мужской род на согласную: «боец» → «бойц-», «огонёк» → «огоньк-», «замок» → «замк-».
  const stems = [word];
  if (word.length >= 4 && /(ок|ек|ец)$/.test(word)) {
    const head = word.slice(0, -2);
    const last = word.slice(-1);
    stems.push(/[аеиоуыэюя]$/.test(head) ? `${head}й${last}` : `${head}${last}`);
    if (/[лнр]$/.test(head) && !word.endsWith('ок')) stems.push(`${head}ь${last}`);
  }
  return [...forms, ...stems.flatMap((stem) => add(stem, stem === word ? MASCULINE : MASCULINE.slice(1)))];
}

/**
 * Формы нарицательного слова из названия статьи: сверх форм места — множественное число во всех
 * падежах («приёмные дни», «кортиков»), беглые гласные и слова от трёх букв. Только целые формы.
 */
export function articleWordForms(word: string): string[] {
  const normalized = normalizeName(word);
  const cut = normalized.lastIndexOf('-') + 1;
  const head = normalized.slice(0, cut);
  const tail = normalized.slice(cut);
  // «НИИ», «МУР»: заглавные подряд — аббревиатура.
  if (/\p{Lu}{2}/u.test(word)) {
    return /[аеиоуыэюя]$/.test(tail) ? [normalized] : nameWordForms(normalized);
  }
  if (!/^[а-я]{3,}$/.test(tail)) return nameWordForms(normalized);
  const others = commonForms(tail).filter((form) => !COMMON_WORDS.has(form));
  return [...new Set([tail, ...others])].map((form) => head + form);
}

/** Разговорное обращение: «Ань», «Саш», «Мир». */
export function vocativeForm(word: string): string | null {
  const normalized = normalizeName(word);
  if (!/^[а-я]*[бвгджзклмнпрстфхцчшщ][ая]$/.test(normalized)) return null;
  const base = normalized.slice(0, -1);
  return normalized.endsWith('я') ? `${base}ь` : base;
}
