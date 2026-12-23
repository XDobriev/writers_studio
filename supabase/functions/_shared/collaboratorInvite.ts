// Приглашение соавтора (F-1): разбор запроса и письмо. Чистый модуль — тестируется из Vitest.
// Письмо транзакционное (по действию владельца), без согласия на рассылку и без List-Unsubscribe.
import { clip, escapeHtml } from './crypto.ts';
import { emailLayout } from './emailLayout.ts';
import { isDeliverableEmail } from './email.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SITE_URL = 'https://avtorstudio.com';
// То же правило, что в create_book_invitation: «x<имя@почта>» — тот же ящик под новой строкой.
const NOT_IN_ADDRESS = /[<>()[\],;:"\\]|\.$/;

export type InviteRole = 'editor' | 'viewer';

export type InviteRequest =
  | { ok: true; bookId: string; email: string | null; role: InviteRole }
  | { ok: false };

/**
 * Тело: { book_id, role, email? }. Без email — приглашение по ссылке (письмо не уходит).
 * Адрес приводится к нижнему регистру; нероссийские и синтетические (*.local) отклоняются.
 */
export function parseInviteRequest(raw: string): InviteRequest {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return { ok: false };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false };
  const { book_id: bookId, role, email } = body as Record<string, unknown>;
  if (typeof bookId !== 'string' || !UUID_RE.test(bookId)) return { ok: false };
  if (role !== 'editor' && role !== 'viewer') return { ok: false };
  if (email === undefined || email === null || email === '') return { ok: true, bookId, email: null, role };
  if (typeof email !== 'string') return { ok: false };
  const normalized = email.trim().toLowerCase();
  if (normalized.length > 254 || !isDeliverableEmail(normalized) || NOT_IN_ADDRESS.test(normalized)) return { ok: false };
  return { ok: true, bookId, email: normalized, role };
}

/**
 * Аргументы RPC create_book_invitation. Ключ p_email нужен всегда, даже при null: без него
 * PostgREST ищет функцию из двух параметров и отвечает PGRST202 (у функции три, без значений по умолчанию).
 */
export function inviteRpcArgs(req: { bookId: string; email: string | null; role: InviteRole }) {
  return { p_book: req.bookId, p_email: req.email, p_role: req.role };
}

export function inviteLink(token: string): string {
  return `${SITE_URL}/invite/${token}`;
}

const ROLE_TEXT: Record<InviteRole, string> = {
  editor: 'редактора: вы сможете писать и править главы, героев, хронологию и карту',
  viewer: 'читателя: вы сможете открыть книгу и прочитать её, не меняя',
};

// Что считать адресом: схема, www, почта, домен с путём, домен в известной зоне, домен с
// зоной строчными буквами или IP. «St.Petersburg», «J.K.Rowling» и «Node.js» — обычные слова.
const ZONES = 'com|net|org|ru|su|info|biz|xyz|top|online|site|shop|store|app|dev|io|co|me|cc|tv|ly|link|click|pro|club'
  + '|live|space|website|tech|fun|icu|vip|life|world|to|ws|uk|de|fr|es|pl|ua|by|kz|uz|cn|in|nl|eu|us|tk|ml|ga|cf|gq|pw'
  + '|рф|рус|онлайн|сайт|бел|укр';
const LINK_RE = new RegExp([
  String.raw`:\/\/`,
  String.raw`(?<![\p{L}\p{N}])www\.[\p{L}\p{N}]`,
  String.raw`[^\s@]@[\p{L}\p{N}_-]+\.[\p{L}\p{N}]`,
  String.raw`[\p{L}\p{N}-]\.\p{L}{2,}(?::\d+)?\/`,
  String.raw`[\p{L}\p{N}_-]\.(?:${ZONES}|xn--[a-z0-9-]+)(?![\p{L}\p{N}])`,
  String.raw`(?:\d{1,3}\.){3}\d{1,3}`,
].join('|'), 'iu');
// Зона не из списка: от двух знаков перед точкой и строчными после неё. Без флага i.
const LOWERCASE_ZONE_RE = /[\p{L}\p{N}_-]{2}\.(?!js(?![a-z]))[a-z]{2,}(?![\p{L}\p{N}])/u;
const CYRILLIC_ZONE_RE = /[\p{L}\p{N}_-]\.(?:москва|дети)(?![\p{L}\p{N}])/iu;

// Приведённая копия только для проверки: NFKC и удаление невидимых символов не дают записать
// адрес похожими знаками, но меняют «№», «…», «½» и составные эмодзи.
function looksLikeLink(word: string): boolean {
  const plain = word.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/。/g, '.');
  return [LINK_RE, LOWERCASE_ZONE_RE, CYRILLIC_ZONE_RE].some((re) => re.test(plain));
}

/**
 * Имя и название пишет пользователь, а письмо уходит от имени сервиса на чужой адрес:
 * слова с адресами из этих полей убираются, остальные попадают в письмо как введены.
 */
export function withoutLinks(value: string): string {
  // Обрезка до разбора: поля показываются короче, а длинная строка не должна занимать функцию.
  return value
    .slice(0, 500)
    .split(/\s+/)
    .filter((word) => word && !looksLikeLink(word))
    .join(' ');
}

export function inviteEmail(opts: {
  inviterName: string;
  bookTitle: string;
  role: InviteRole;
  link: string;
}): { subject: string; html: string; plaintext: string } {
  const inviter = clip(withoutLinks(opts.inviterName), 60) || 'Автор';
  const title = clip(withoutLinks(opts.bookTitle), 120) || 'Без названия';
  const roleLine = ROLE_TEXT[opts.role];
  const lines = [
    `${inviter} приглашает вас в книгу «${title}» в роли ${roleLine}.`,
    'Чтобы принять приглашение, войдите в Авторскую студию или зарегистрируйтесь: ссылка действует 7 дней. Книга появится у вас в списке рядом с вашими.',
  ];
  const plainNote = 'Если вы не ждали это письмо, просто проигнорируйте его: без вашего действия ничего не произойдёт.';
  return {
    subject: `${inviter} приглашает вас в книгу «${title}»`,
    html: emailLayout({
      title: 'Приглашение в книгу',
      paragraphs: lines.map(escapeHtml),
      button: { label: 'Принять приглашение', href: escapeHtml(opts.link) },
      note: `${escapeHtml(plainNote)} Вопросы — support@avtorstudio.com`,
    }),
    plaintext: [...lines, '', `Принять приглашение: ${opts.link}`, '', plainNote].join('\n'),
  };
}
