// Телефонный снимок редактора — это LCP лендинга. По отдельному адресу он делит медленный канал
// с сотнями килобайт JS и приходит через секунды после первого кадра, поэтому лежит прямо в
// странице (G-16). Компьютерный кадр тяжелее втрое и остаётся по адресу.
const PHONE_SOURCE = /(<source[^>]*\ssrcset=")(\/hero\/editor-phone\.webp)\?v=\w+(")/;

export function inlinePhoneHero(html, readImage) {
  if (/<source[^>]*\ssrcset="data:image\/webp/.test(html)) return html;
  if (!PHONE_SOURCE.test(html)) throw new Error('в странице не найден телефонный снимок (/hero/editor-phone.webp)');
  return html.replace(PHONE_SOURCE, (_, before, path, after) =>
    `${before}data:image/webp;base64,${readImage(path).toString('base64')}${after}`);
}
