import { describe, expect, it } from 'vitest';
import { inviteEmail, inviteLink, inviteRpcArgs, parseInviteRequest, withoutLinks } from './collaboratorInvite.ts';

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
  it('в имени и названии не остаётся ссылок и доменов', () => {
    const m = inviteEmail({
      inviterName: 'Анна https://example.com/a', bookTitle: 'Тихий дом www.example.org', role: 'editor', link,
    });
    expect(m.subject).toBe('Анна приглашает вас в книгу «Тихий дом»');
    expect(`${m.html}${m.plaintext}`).not.toMatch(/example\.(com|org)/);
  });
  it('пустое имя и название заменяются нейтральными', () => {
    const m = inviteEmail({ inviterName: '  ', bookTitle: '', role: 'editor', link });
    expect(m.subject).toBe('Автор приглашает вас в книгу «Без названия»');
  });
});

describe('withoutLinks', () => {
  it.each([
    'http://example.com', 'HTTPS://EXAMPLE.COM/путь?q=1', 'www.example', 'example.com', 'пример.рф',
    'sub.example.co.uk/a', 'name@example.com', '192.168.0.1', 'xn--e1afmkfd.xn--p1ai', 'ｅｘａｍｐｌｅ．ｃｏｍ',
    'exam\u200Bple.com', 'example。com', 'example.com:8080', 'сайт.онлайн', 'bit.ly/abc', 'example.zz/path',
    't.me/name', 'name@example.zz', '«www.example.zz»', 'ftp://host',
    'goo.gl', 'evil.ai', 'sber.id', 'сайт.москва',
  ])('убирает «%s»', (value) => {
    expect(withoutLinks(`до ${value} после`)).toBe('до после');
  });

  it.each([
    'Тихий дом', 'Том 2.5: возвращение', 'И.О. Фамилия', 'Что было, то было... и т.д.', 'S.T.A.L.K.E.R.',
    'Глава 1. Начало', 'Анна-Мария «Дом»', 'Версия 2.0',
    'J.K.Rowling', 'Dr.House', 'St.Petersburg', 'Node.js', 'Node.js для всех', 'Awww... почта @ дом',
    // Текст письма — тот же, что ввёл пользователь: приведение знаков нужно только для проверки.
    'Палата №6', 'Война… и мир', 'Знак™ на ½ м²', 'Семья 👨\u200D👩\u200D👧',
  ])('не трогает «%s»', (value) => {
    expect(withoutLinks(value)).toBe(value);
  });
});

describe('parseInviteRequest: не адрес', () => {
  it('отклоняет скобки, кавычки, разделители и точку в конце: функция отвечает «Проверьте адрес почты»', () => {
    const base = { book_id: '11111111-1111-4111-8111-111111111111', role: 'editor' };
    for (const email of ['x1<victim@mail.ru>', '<victim@mail.ru>', '"x"victim@mail.ru', 'a@mail.ru,b@mail.ru', 'victim@mail.ru.']) {
      expect(parseInviteRequest(JSON.stringify({ ...base, email })).ok, email).toBe(false);
    }
  });
});
