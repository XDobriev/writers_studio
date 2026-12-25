// Сравнение программ для писателей: единственный источник для таблицы, фильтра и «Когда какая подходит».
// Факты только с официальных страниц (`source`). При перепроверке обновить и APPS_CHECKED.
// Правила сравнения: docs/features/writing-apps.md.

export const APPS_CHECKED = '24 декабря 2026';

export const APP_NEEDS = [
  { id: 'phone', label: 'С телефона', miss: 'телефон' },
  { id: 'offline', label: 'Без интернета', miss: 'работа без интернета' },
  { id: 'ru', label: 'На русском', miss: 'русский интерфейс' },
  { id: 'heroes', label: 'Много героев', miss: 'карточки героев' },
  { id: 'free', label: 'Бесплатно', miss: 'весь роман бесплатно' },
  { id: 'local', label: 'Без облака', miss: 'работа без облака' },
] as const;

export type AppNeed = (typeof APP_NEEDS)[number]['id'];

/** `unknown` — на официальных страницах подтверждения нет: пишем «не подтверждено», а не «нет». */
type Fit = 'yes' | 'no' | 'unknown';

export interface WritingApp {
  name: string;
  own?: true;
  source: string;
  where: string;
  offline: string;
  heroes: string;
  price: string;
  best: string;
  fit: Record<AppNeed, Fit>;
  /** По отдельности условия выполнены, вместе нет: например, бесплатна только версия для браузера. */
  clashes?: readonly { needs: readonly [AppNeed, AppNeed]; miss: string }[];
}

/** Наша первая, остальные по алфавиту. */
export const WRITING_APPS: readonly WritingApp[] = [
  {
    name: 'Авторская студия', own: true, source: '/',
    where: 'Браузер на компьютере, планшете и телефоне',
    offline: 'Да, если книга уже открывалась на этом устройстве',
    heroes: 'Карточки, связи по главам, карта мира, хронология, энциклопедия',
    price: 'Одна книга и три героя бесплатно. Дальше 399 ₽ в месяц или 4 990 ₽ навсегда',
    best: 'У вас роман или серия, героев много, и отношения между ними меняются. Искусственного интеллекта внутри нет.',
    fit: { phone: 'yes', offline: 'yes', ru: 'yes', heroes: 'yes', free: 'yes', local: 'no' },
    clashes: [{ needs: ['heroes', 'free'], miss: 'больше трёх героев бесплатно' }],
  },
  {
    name: 'Google Документы', source: 'https://support.google.com/docs/answer/6388102?hl=ru',
    where: 'Браузер, Android, iPhone и iPad',
    offline: 'Да, если включить заранее',
    heroes: 'Нет',
    price: 'Бесплатно',
    best: 'У вас рассказ или повесть, и текст вместе с вами правит редактор. Устанавливать ничего не нужно.',
    fit: { phone: 'yes', offline: 'yes', ru: 'yes', heroes: 'no', free: 'yes', local: 'no' },
  },
  {
    name: 'Microsoft Word', source: 'https://www.microsoft.com/ru-ru/microsoft-365/word',
    where: 'Windows, macOS, браузер, Android, iPhone и iPad',
    offline: 'Да, в программе на компьютере',
    heroes: 'Нет',
    price: 'В браузере бесплатно, программа на компьютер платная',
    best: 'Издательство ждёт DOCX с правками, а Word у вас уже стоит.',
    fit: { phone: 'yes', offline: 'yes', ru: 'yes', heroes: 'no', free: 'yes', local: 'yes' },
    clashes: [
      { needs: ['offline', 'free'], miss: 'бесплатно без интернета' },
      { needs: ['local', 'free'], miss: 'бесплатно без облака' },
    ],
  },
  {
    name: 'Novelist', source: 'https://play.google.com/store/apps/details?id=it.returntrue.novelist&hl=ru',
    where: 'Android, iPhone и iPad, браузер',
    offline: 'Официально не указано',
    heroes: 'Карточки героев и мест, доска сюжета',
    price: 'Бесплатно, без рекламы',
    best: 'Вы пишете в основном с телефона и не хотите платить. Русский перевод есть, но в отзывах пишут о неточностях.',
    fit: { phone: 'yes', offline: 'unknown', ru: 'yes', heroes: 'yes', free: 'yes', local: 'unknown' },
  },
  {
    name: 'Scrivener', source: 'https://www.literatureandlatte.com/store/scrivener',
    where: 'Windows, macOS, iPhone и iPad',
    offline: 'Да',
    heroes: 'Шаблоны карточек героев и мест',
    price: '30 дней на пробу, потом разовая покупка. Для Windows 69,99 €',
    best: 'Вы любите тонкие настройки и готовы разбираться. На Android её нет, русского интерфейса в версии для Mac тоже.',
    fit: { phone: 'yes', offline: 'yes', ru: 'unknown', heroes: 'yes', free: 'no', local: 'yes' },
  },
  {
    name: 'Story Architect', source: 'https://starc.app/ru/pricing/',
    where: 'Windows, macOS, Linux, Android, iPhone и iPad',
    offline: 'Да, проекты хранятся файлами',
    heroes: 'Карточки бесплатно, связи и хронология в Pro',
    price: 'Бесплатно без ограничения проектов. Pro 375 ₽ в месяц при оплате за год или 13 500 ₽ навсегда',
    best: 'Вы пишете ещё и сценарии или хотите программу на компьютер. На телефон проекты пока переносят вручную.',
    fit: { phone: 'yes', offline: 'yes', ru: 'yes', heroes: 'yes', free: 'yes', local: 'yes' },
  },
  {
    name: 'yWriter', source: 'https://www.spacejock.com/yWriter7.html',
    where: 'Windows. Версии для телефона и Mac платные',
    offline: 'Да',
    heroes: 'Герои, места, сцены',
    price: 'На Windows бесплатно',
    best: 'Вы пишете на Windows, собираете роман из сцен и не хотите платить.',
    fit: { phone: 'yes', offline: 'yes', ru: 'unknown', heroes: 'yes', free: 'yes', local: 'yes' },
    clashes: [{ needs: ['phone', 'free'], miss: 'бесплатно на телефоне' }],
  },
  {
    name: 'Стол Писателя', source: 'https://writerdesk.ru/',
    where: 'Браузер на компьютере и телефоне',
    offline: 'Нет, разработчик пишет, что это в работе',
    heroes: 'Карточки, связи, карта мира, хронология, энциклопедия',
    price: 'Одна книга до 10 000 слов бесплатно. Дальше от 590 ₽ в месяц',
    best: 'Вам нужны разбор рукописи и подсказки искусственного интеллекта. Его можно и отключить.',
    fit: { phone: 'yes', offline: 'no', ru: 'yes', heroes: 'yes', free: 'no', local: 'no' },
  },
];

/** Что из выбранного программе не подходит. Пустые списки — подходит полностью. */
export function appMisses(app: WritingApp, needs: ReadonlySet<AppNeed>): { no: string[]; unknown: string[] } {
  const chosen = APP_NEEDS.filter((n) => needs.has(n.id));
  const by = (fit: Fit) => chosen.filter((n) => app.fit[n.id] === fit).map((n) => n.miss);
  const clashes = (app.clashes ?? []).filter((c) => c.needs.every((n) => needs.has(n))).map((c) => c.miss);
  return { no: [...by('no'), ...clashes], unknown: by('unknown') };
}
