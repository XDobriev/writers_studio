// Соавторы книги (F-1): приглашение, принятие, список, удаление.
// Права проверяет БД (RLS и RPC, см. docs/features/collaboration.md); здесь — только вызовы и тексты ошибок.
import { supabase, type Book } from './supabase';

export type BookRole = 'owner' | 'editor' | 'viewer';
export type InviteRole = Exclude<BookRole, 'owner'>;

export const ROLE_LABELS: Record<BookRole, string> = {
  owner: 'Владелец',
  editor: 'Редактор',
  viewer: 'Читатель',
};

export interface CollaboratorEntry {
  kind: 'member' | 'invitation';
  /** Для приглашения — его id, для участника — null. */
  id: string | null;
  userId: string | null;
  /** Адрес из приглашения; null — приглашение по ссылке. */
  email: string | null;
  role: InviteRole;
  createdAt: string;
  expiresAt: string | null;
}

export class CollaboratorError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'CollaboratorError';
  }
}

const INVITE_ERRORS: Record<string, string> = {
  rate_limit: 'Слишком много приглашений за сутки. Попробуйте завтра.',
  recipient_limit: 'На этот адрес за сутки уже ушло два приглашения. Возьмите ссылку без письма и передайте её сами.',
  collaborator_limit: 'В книге уже максимум соавторов и приглашений. Уберите лишних и повторите.',
  forbidden: 'Приглашать в книгу может только её владелец.',
  'invalid request': 'Проверьте адрес почты.',
};

/** Книга чужая для текущего пользователя (он соавтор). */
export function isBookOwner(book: Pick<Book, 'user_id'> | null | undefined, userId: string | null | undefined): boolean {
  return !!book && !!userId && book.user_id === userId;
}

export async function inviteCollaborator(input: {
  bookId: string;
  role: InviteRole;
  email: string | null;
}): Promise<{ link: string; emailed: boolean }> {
  const { data, error } = await supabase.functions.invoke<{ link: string; emailed: boolean }>('invite-collaborator', {
    body: { book_id: input.bookId, role: input.role, ...(input.email ? { email: input.email } : {}) },
  });
  if (error || !data?.link) {
    let code = '';
    try {
      code = ((await (error as unknown as { context: Response }).context.json()) as { error?: string }).error ?? '';
    } catch { /* тело ответа недоступно (офлайн, сбой сети) */ }
    throw new CollaboratorError(code, INVITE_ERRORS[code] ?? 'Не удалось создать приглашение. Проверьте соединение и попробуйте ещё раз.');
  }
  return data;
}

/** Принять приглашение по токену из ссылки. Возвращает id книги. */
export async function acceptInvitation(token: string): Promise<string> {
  const { data, error } = await supabase.rpc('accept_book_invitation', { p_token: token });
  if (error || typeof data !== 'string') {
    // P0002 — токен неизвестен, просрочен, уже использован или это своя книга: причину не раскрываем.
    if (error?.code === 'P0002') {
      throw new CollaboratorError('invalid_invitation', 'Приглашение недействительно: оно просрочено, уже использовано или ведёт в вашу собственную книгу.');
    }
    throw new CollaboratorError('unknown', 'Не удалось принять приглашение. Проверьте соединение и попробуйте ещё раз.');
  }
  return data;
}

/** Платный ли тариф владельца книги; null — книга пользователю недоступна. Сам профиль соавтор не видит. */
export async function getBookOwnerIsPaid(bookId: string): Promise<boolean | null> {
  const { data, error } = await supabase.rpc('book_owner_is_paid', { p_book: bookId });
  if (error) throw error;
  return data;
}

export async function listCollaborators(bookId: string): Promise<CollaboratorEntry[]> {
  const { data, error } = await supabase.rpc('list_book_collaborators', { p_book: bookId });
  if (error) throw error;
  return (data ?? []).map((r) => ({
    kind: r.kind === 'invitation' ? 'invitation' : 'member',
    id: r.id,
    userId: r.user_id,
    email: r.email,
    role: r.role === 'viewer' ? 'viewer' : 'editor',
    createdAt: r.created_at,
    expiresAt: r.expires_at,
  }));
}

/** Как назвать соавтора в списке: у вошедших через Telegram и VK почта служебная, она ничего не говорит. */
export function collaboratorLabel(email: string | null): string {
  if (email?.endsWith('@telegram.local')) return 'Соавтор, вход через Telegram';
  if (email?.endsWith('@vk.local')) return 'Соавтор, вход через VK';
  return email ?? 'Соавтор';
}

export async function removeCollaborator(bookId: string, userId: string): Promise<void> {
  const { error } = await supabase.rpc('remove_book_collaborator', { p_book: bookId, p_user: userId });
  if (error) throw error;
}

export async function revokeInvitation(invitationId: string): Promise<void> {
  const { error } = await supabase.rpc('revoke_book_invitation', { p_invitation: invitationId });
  if (error) throw error;
}

/** Роли пользователя во всех чужих книгах, куда его пригласили: { bookId: роль }. Свои книги сюда не входят. */
export async function listMyCollaborations(userId: string): Promise<Record<string, InviteRole>> {
  const { data, error } = await supabase
    .from('book_collaborators')
    .select('book_id, role')
    .eq('user_id', userId);
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((r) => [r.book_id, r.role === 'viewer' ? 'viewer' : 'editor'] as const));
}

/** Роль в книге: владелец известен без запроса, остальные — из списка приглашений пользователя. */
export function roleInBook(
  book: Pick<Book, 'id' | 'user_id'> | null | undefined,
  userId: string | null | undefined,
  collaborations: Record<string, InviteRole> | undefined,
): BookRole | null {
  if (!book || !userId) return null;
  if (book.user_id === userId) return 'owner';
  return collaborations?.[book.id] ?? null;
}
