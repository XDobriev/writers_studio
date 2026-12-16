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

/** Разговорное обращение: «Ань», «Саш», «Мир». */
export function vocativeForm(word: string): string | null {
  const normalized = normalizeName(word);
  if (!/^[а-я]*[бвгджзклмнпрстфхцчшщ][ая]$/.test(normalized)) return null;
  const base = normalized.slice(0, -1);
  return normalized.endsWith('я') ? `${base}ь` : base;
}
