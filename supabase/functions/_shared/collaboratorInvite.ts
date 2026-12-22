// Приглашение соавтора (F-1): разбор запроса и письмо. Чистый модуль — тестируется из Vitest.
// Письмо транзакционное (по действию владельца), без согласия на рассылку и без List-Unsubscribe.
import { clip, escapeHtml } from './crypto.ts';
import { emailLayout } from './emailLayout.ts';
import { isDeliverableEmail } from './email.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SITE_URL = 'https://avtorstudio.com';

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
  if (normalized.length > 254 || !isDeliverableEmail(normalized)) return { ok: false };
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

// Адрес сайта или почты: со схемой, с www, с доменной зоной или из одних чисел.
const LINK_RE = /:\/\/|www\.|[\p{L}\p{N}_-]\.(?:[a-z]{2,}|xn--[a-z0-9-]+|рф|рус|москва|онлайн|сайт|дети)(?![\p{L}\p{N}])|(?:\d{1,3}\.){3}\d{1,3}/iu;

/**
 * Имя и название пишет пользователь, а письмо уходит от имени сервиса на чужой адрес:
 * ссылок и доменов в этих полях не остаётся. NFKC и удаление невидимых символов —
 * чтобы адрес нельзя было записать похожими знаками.
 */
export function withoutLinks(value: string): string {
  // Обрезка до разбора: поля показываются короче, а длинная строка не должна занимать функцию.
  return value
    .slice(0, 500)
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/。/g, '.')
    .split(/\s+/)
    .filter((word) => word && !LINK_RE.test(word))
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
