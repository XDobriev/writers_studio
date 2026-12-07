import { describe, expect, it } from 'vitest';
import { inviteEmail, inviteLink, inviteRpcArgs, parseInviteRequest } from './collaboratorInvite.ts';

describe('inviteRpcArgs', () => {
  it('всегда содержит p_email, даже без адреса (иначе PostgREST не находит функцию)', () => {
    const args = inviteRpcArgs({ bookId: 'b', email: null, role: 'editor' });
    expect(Object.keys(args).sort()).toEqual(['p_book', 'p_email', 'p_role']);
    expect(args.p_email).toBeNull();
  });

  it('передаёт адрес как есть', () => {
    expect(inviteRpcArgs({ bookId: 'b', email: 'a@b.ru', role: 'viewer' })).toEqual({
      p_book: 'b', p_email: 'a@b.ru', p_role: 'viewer',
    });
  });
});

const ID = '123e4567-e89b-12d3-a456-426614174000';
const body = (o: Record<string, unknown>) => JSON.stringify(o);

describe('parseInviteRequest', () => {
  it('принимает книгу, роль и email; адрес нормализуется', () => {
    expect(parseInviteRequest(body({ book_id: ID, role: 'editor', email: '  Anna@Example.com ' })))
      .toEqual({ ok: true, bookId: ID, email: 'anna@example.com', role: 'editor' });
  });
  it('без email — приглашение по ссылке', () => {
    for (const email of [undefined, null, '']) {
      expect(parseInviteRequest(body({ book_id: ID, role: 'viewer', email })))
        .toEqual({ ok: true, bookId: ID, email: null, role: 'viewer' });
    }
  });
  it('отклоняет мусор, чужие роли и недоставляемые адреса', () => {
    const bad = [
      'not json', '[]', 'null', '1',
      body({ role: 'editor' }),
      body({ book_id: 'x', role: 'editor' }),
      body({ book_id: ID, role: 'owner' }),
      body({ book_id: ID }),
      body({ book_id: ID, role: 'editor', email: 'tg_1@telegram.local' }),
      body({ book_id: ID, role: 'editor', email: 'не-адрес' }),
      body({ book_id: ID, role: 'editor', email: 5 }),
      body({ book_id: ID, role: 'editor', email: 'a'.repeat(250) + '@example.com' }),
    ];
    for (const raw of bad) expect(parseInviteRequest(raw)).toEqual({ ok: false });
  });
});

describe('inviteEmail', () => {
  const link = inviteLink('abc123');
  it('ссылка ведёт на /invite/<токен>', () => {
    expect(link).toBe('https://avtorstudio.com/invite/abc123');
  });
  it('в письме имя, название книги, роль и ссылка', () => {
    const m = inviteEmail({ inviterName: 'Анна', bookTitle: 'Тихий дом', role: 'editor', link });
    expect(m.subject).toBe('Анна приглашает вас в книгу «Тихий дом»');
    expect(m.html).toContain('Принять приглашение');
    expect(m.html).toContain(link);
    expect(m.plaintext).toContain(link);
    expect(m.plaintext).toContain('редактора');
  });
  it('роль читателя описана отдельно', () => {
    const m = inviteEmail({ inviterName: 'Анна', bookTitle: 'Книга', role: 'viewer', link });
    expect(m.plaintext).toContain('читателя');
    expect(m.plaintext).not.toContain('редактора');
  });
  it('пользовательский ввод экранируется и обрезается', () => {
    const m = inviteEmail({
      inviterName: '<img src=x onerror=alert(1)>', bookTitle: '"><script>x</script>'.repeat(20), role: 'editor', link,
    });
    expect(m.html).not.toContain('<script>');
    expect(m.html).not.toContain('<img src=x');
    expect(m.subject.length).toBeLessThan(260);
  });
  it('пустое имя и название заменяются нейтральными', () => {
    const m = inviteEmail({ inviterName: '  ', bookTitle: '', role: 'editor', link });
    expect(m.subject).toBe('Автор приглашает вас в книгу «Без названия»');
  });
});
