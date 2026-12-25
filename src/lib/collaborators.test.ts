import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CollaboratorError, acceptInvitation, inviteCollaborator, isBookOwner,
  listCollaborators, listMyCollaborations, removeCollaborator, revokeInvitation, roleInBook, collaboratorLabel } from './collaborators';

const invoke = vi.fn();
const rpc = vi.fn();
const eq = vi.fn();
const select = vi.fn(() => ({ eq }));
const from = vi.fn(() => ({ select }));

vi.mock('./supabase', () => ({
  supabase: {
    functions: { invoke: (...a: unknown[]) => invoke(...a) },
    rpc: (...a: unknown[]) => rpc(...a),
    from: (...a: unknown[]) => from(...(a as [])),
  },
}));

const httpError = (code: string) => ({ context: { json: async () => ({ error: code }) } });

beforeEach(() => vi.clearAllMocks());

describe('isBookOwner', () => {
  it('владелец только при совпадении user_id', () => {
    expect(isBookOwner({ user_id: 'a' }, 'a')).toBe(true);
    expect(isBookOwner({ user_id: 'a' }, 'b')).toBe(false);
    expect(isBookOwner({ user_id: 'a' }, null)).toBe(false);
    expect(isBookOwner(null, 'a')).toBe(false);
  });
});

describe('inviteCollaborator', () => {
  it('отправляет книгу, роль и адрес', async () => {
    invoke.mockResolvedValue({ data: { link: 'https://x/invite/t', emailed: true }, error: null });
    const r = await inviteCollaborator({ bookId: 'b', role: 'editor', email: 'a@b.co' });
    expect(r).toEqual({ link: 'https://x/invite/t', emailed: true });
    expect(invoke).toHaveBeenCalledWith('invite-collaborator', { body: { book_id: 'b', role: 'editor', email: 'a@b.co' } });
  });
  it('без адреса поле email не передаётся', async () => {
    invoke.mockResolvedValue({ data: { link: 'l', emailed: false }, error: null });
    await inviteCollaborator({ bookId: 'b', role: 'viewer', email: null });
    expect(invoke).toHaveBeenCalledWith('invite-collaborator', { body: { book_id: 'b', role: 'viewer' } });
  });
  it.each([
    ['rate_limit', /Слишком много/],
    ['collaborator_limit', /максимум/],
    ['recipient_limit', /два приглашения/],
    ['forbidden', /только её владелец/],
  ])('ошибка %s превращается в понятный текст', async (code, text) => {
    invoke.mockResolvedValue({ data: null, error: httpError(code) });
    await expect(inviteCollaborator({ bookId: 'b', role: 'editor', email: null })).rejects.toMatchObject({ code, message: expect.stringMatching(text) });
  });
  it('сбой сети — общий текст', async () => {
    invoke.mockResolvedValue({ data: null, error: new Error('fetch failed') });
    await expect(inviteCollaborator({ bookId: 'b', role: 'editor', email: null })).rejects.toBeInstanceOf(CollaboratorError);
  });
});

describe('acceptInvitation', () => {
  it('возвращает id книги', async () => {
    rpc.mockResolvedValue({ data: 'book-1', error: null });
    await expect(acceptInvitation('tok')).resolves.toBe('book-1');
    expect(rpc).toHaveBeenCalledWith('accept_book_invitation', { p_token: 'tok' });
  });
  it('недействительный токен не раскрывает причину', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0002', message: 'invalid_invitation' } });
    await expect(acceptInvitation('bad')).rejects.toMatchObject({ code: 'invalid_invitation' });
  });
  it('прочие ошибки — общий текст', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '500', message: 'boom' } });
    await expect(acceptInvitation('t')).rejects.toMatchObject({ code: 'unknown' });
  });
});

describe('список и удаление', () => {
  it('listCollaborators приводит строки RPC к записям', async () => {
    rpc.mockResolvedValue({
      data: [
        { kind: 'member', id: null, user_id: 'u1', email: 'a@b.co', role: 'editor', created_at: 't1', expires_at: null },
        { kind: 'invitation', id: 'i1', user_id: null, email: null, role: 'viewer', created_at: 't2', expires_at: 't3' },
      ],
      error: null,
    });
    await expect(listCollaborators('b')).resolves.toEqual([
      { kind: 'member', id: null, userId: 'u1', email: 'a@b.co', role: 'editor', createdAt: 't1', expiresAt: null },
      { kind: 'invitation', id: 'i1', userId: null, email: null, role: 'viewer', createdAt: 't2', expiresAt: 't3' },
    ]);
  });
  it('removeCollaborator и revokeInvitation зовут RPC и пробрасывают ошибку', async () => {
    rpc.mockResolvedValue({ error: null });
    await removeCollaborator('b', 'u');
    expect(rpc).toHaveBeenCalledWith('remove_book_collaborator', { p_book: 'b', p_user: 'u' });
    await revokeInvitation('i');
    expect(rpc).toHaveBeenCalledWith('revoke_book_invitation', { p_invitation: 'i' });
    rpc.mockResolvedValue({ error: new Error('x') });
    await expect(removeCollaborator('b', 'u')).rejects.toThrow('x');
  });
});

describe('роли пользователя', () => {
  it('listMyCollaborations собирает карту книга → роль', async () => {
    eq.mockResolvedValue({ data: [{ book_id: 'b1', role: 'editor' }, { book_id: 'b2', role: 'viewer' }], error: null });
    await expect(listMyCollaborations('u')).resolves.toEqual({ b1: 'editor', b2: 'viewer' });
    expect(from).toHaveBeenCalledWith('book_collaborators');
    expect(eq).toHaveBeenCalledWith('user_id', 'u');
  });
  it('roleInBook: владелец, соавтор, посторонний, нет данных', () => {
    const book = { id: 'b1', user_id: 'owner' };
    expect(roleInBook(book, 'owner', {})).toBe('owner');
    expect(roleInBook(book, 'me', { b1: 'editor' })).toBe('editor');
    expect(roleInBook(book, 'me', { b2: 'editor' })).toBeNull();
    expect(roleInBook(book, 'me', undefined)).toBeNull();
    expect(roleInBook(null, 'me', {})).toBeNull();
    expect(roleInBook(book, null, {})).toBeNull();
  });
});

describe('collaboratorLabel', () => {
  it('служебную почту Telegram и VK владельцу не показывает', () => {
    expect(collaboratorLabel('tg-1@telegram.local')).toBe('Соавтор, вход через Telegram');
    expect(collaboratorLabel('vk-1@vk.local')).toBe('Соавтор, вход через VK');
    expect(collaboratorLabel('a@b.ru')).toBe('a@b.ru');
  });
});
