// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CollaboratorsModal } from './CollaboratorsModal';
import { QUERY_KEYS } from '../lib/queries';
import { CollaboratorError, type CollaboratorEntry } from '../lib/collaborators';

const inviteCollaborator = vi.fn();
const removeCollaborator = vi.fn();
const revokeInvitation = vi.fn();
const listCollaborators = vi.fn();
const getBook = vi.fn();

vi.mock('../lib/books', async (orig) => ({
  ...(await orig<typeof import('../lib/books')>()),
  getBook: (...a: unknown[]) => getBook(...a),
}));

vi.mock('../lib/collaborators', async (orig) => ({
  ...(await orig<typeof import('../lib/collaborators')>()),
  inviteCollaborator: (...a: unknown[]) => inviteCollaborator(...a),
  removeCollaborator: (...a: unknown[]) => removeCollaborator(...a),
  revokeInvitation: (...a: unknown[]) => revokeInvitation(...a),
  listCollaborators: (...a: unknown[]) => listCollaborators(...a),
}));

const MEMBER: CollaboratorEntry = { kind: 'member', id: null, userId: 'u1', email: 'anna@example.com', role: 'editor', createdAt: '2026-12-01T00:00:00Z', expiresAt: null };
const PENDING: CollaboratorEntry = { kind: 'invitation', id: 'i1', userId: null, email: null, role: 'editor', createdAt: '2026-12-02T00:00:00Z', expiresAt: '2026-12-09T00:00:00Z' };

let root: Root;
let host: HTMLDivElement;

async function mount(
  entries: CollaboratorEntry[] = [],
  shareToken: string | null = null,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  listCollaborators.mockResolvedValue(entries);
  getBook.mockResolvedValue({ id: 'book-1', share_token: shareToken });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(createElement(QueryClientProvider, { client },
      createElement(CollaboratorsModal, { open: true, onClose: vi.fn(), bookId: 'book-1' })));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

const q = <T extends Element>(sel: string) => document.body.querySelector<T>(sel);
const buttonByText = (re: RegExp) => [...document.body.querySelectorAll('button')].find((b) => re.test(b.textContent ?? ''));

async function typeEmail(value: string) {
  const input = q<HTMLInputElement>('#collab-email')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('CollaboratorsModal', () => {
  it('пустой список объясняет, что книга видна только владельцу', async () => {
    await mount([]);
    expect(document.body.textContent).toContain('Пока никого. Книга видна только вам.');
  });

  it('заранее предупреждает, что одновременные правки одной главы не объединяются', async () => {
    await mount();
    const desc = q('#' + q('[role="dialog"]')!.getAttribute('aria-describedby'))!;
    expect(desc.textContent).toContain('Не правьте одну главу одновременно: тексты не объединяются.');
    expect(desc.textContent).toContain('второй попадёт в «Версии»');
  });

  it('показывает участников и ожидающие приглашения', async () => {
    await mount([MEMBER, PENDING]);
    expect(document.body.textContent).toContain('anna@example.com');
    expect(document.body.textContent).toContain('Редактор');
    expect(document.body.textContent).toContain('По ссылке');
    expect(buttonByText(/^Убрать$/)).toBeTruthy();
    expect(buttonByText(/^Отозвать$/)).toBeTruthy();
  });

  it('не отправляет приглашение на неверный адрес', async () => {
    await mount();
    await typeEmail('не-адрес');
    await act(async () => { buttonByText(/Пригласить/)!.click(); });
    expect(inviteCollaborator).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Введите адрес почты соавтора');
  });

  it('приглашает редактора по почте и показывает ссылку', async () => {
    inviteCollaborator.mockResolvedValue({ link: 'https://avtorstudio.com/invite/tok', emailed: true });
    await mount();
    await typeEmail('  boris@example.com ');
    await act(async () => { buttonByText(/Пригласить/)!.click(); });
    expect(inviteCollaborator).toHaveBeenCalledWith({ bookId: 'book-1', role: 'editor', email: 'boris@example.com' });
    expect(document.body.textContent).toContain('Письмо отправлено на boris@example.com');
    expect(q<HTMLInputElement>('input[aria-label="Ссылка-приглашение"]')?.value).toBe('https://avtorstudio.com/invite/tok');
  });

  it('если письмо не ушло, предлагает передать ссылку самому', async () => {
    inviteCollaborator.mockResolvedValue({ link: 'https://avtorstudio.com/invite/tok', emailed: false });
    await mount();
    await typeEmail('boris@example.com');
    await act(async () => { buttonByText(/Пригласить/)!.click(); });
    expect(document.body.textContent).toContain('Письмо не отправилось');
  });

  it('ссылка без письма идёт без адреса', async () => {
    inviteCollaborator.mockResolvedValue({ link: 'https://avtorstudio.com/invite/tok2', emailed: false });
    await mount();
    await act(async () => { buttonByText(/Получить ссылку/)!.click(); });
    expect(inviteCollaborator).toHaveBeenCalledWith({ bookId: 'book-1', role: 'editor', email: null });
    expect(q<HTMLInputElement>('input[aria-label="Ссылка-приглашение"]')?.value).toContain('/invite/tok2');
  });

  it('показывает ошибку лимита', async () => {
    inviteCollaborator.mockRejectedValue(new CollaboratorError('collaborator_limit', 'В книге уже максимум соавторов и приглашений.'));
    await mount();
    await typeEmail('boris@example.com');
    await act(async () => { buttonByText(/Пригласить/)!.click(); });
    expect(document.body.textContent).toContain('максимум соавторов');
  });

  it('убрать соавтора — только после подтверждения', async () => {
    removeCollaborator.mockResolvedValue(undefined);
    await mount([MEMBER]);
    await act(async () => { buttonByText(/^Убрать$/)!.click(); });
    expect(removeCollaborator).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('доступ он потеряет');
    const confirm = [...document.body.querySelectorAll('.confirm-dialog button')].find((b) => /^Убрать/.test(b.textContent ?? ''))!;
    await act(async () => { confirm.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(removeCollaborator).toHaveBeenCalledWith('book-1', 'u1');
  });

  it('отзыв приглашения зовёт revokeInvitation', async () => {
    revokeInvitation.mockResolvedValue(undefined);
    await mount([PENDING]);
    await act(async () => { buttonByText(/^Отозвать$/)!.click(); });
    const confirm = [...document.body.querySelectorAll('.confirm-dialog button')].find((b) => /^Отозвать/.test(b.textContent ?? ''))!;
    await act(async () => { confirm.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(revokeInvitation).toHaveBeenCalledWith('i1');
  });
});

describe('CollaboratorsModal: кому видна книга (B-76)', () => {
  const PRIVATE = 'Книга видна только вам';
  const BY_LINK = 'Книгу может прочитать любой, у кого есть ссылка для чтения';
  const cachedClient = (share_token: string | null) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(QUERY_KEYS.book('book-1'), { id: 'book-1', share_token });
    return client;
  };

  it('ссылка для чтения есть: о ней сказано, приватность не обещана', async () => {
    await mount([], 'token-1');
    expect(document.body.textContent).toContain('Пока никого.');
    expect(document.body.textContent).toContain(BY_LINK);
    expect(document.body.textContent).not.toContain(PRIVATE);
  });

  it('о ссылке сказано и тогда, когда соавторы есть', async () => {
    await mount([MEMBER], 'token-1');
    expect(document.body.textContent).toContain(BY_LINK);
  });

  it('ссылку отозвали на другом устройстве: после проверки её нет', async () => {
    await mount([], null, cachedClient('token-1'));
    expect(document.body.textContent).toContain(PRIVATE);
    expect(document.body.textContent).not.toContain(BY_LINK);
  });

  it('пока сервер не ответил, сохранённому «ссылки нет» не верим', async () => {
    let answer!: (book: object) => void;
    getBook.mockReturnValueOnce(new Promise((ok) => { answer = ok; }));
    await mount([], 'token-1', cachedClient(null));
    expect(document.body.textContent).toContain('Пока никого.');
    expect(document.body.textContent).not.toContain(PRIVATE);

    answer({ id: 'book-1', share_token: 'token-1' });
    // React Query сообщает об ответе через таймер: на загруженной машине одного такта мало.
    await vi.waitFor(async () => {
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      expect(document.body.textContent).toContain(BY_LINK);
    });
    expect(document.body.textContent).toContain(BY_LINK);
  });

  it('проверить не удалось: приватность не обещана', async () => {
    getBook.mockRejectedValueOnce(new Error('сбой'));
    await mount([], null, cachedClient(null));
    expect(document.body.textContent).toContain('Пока никого.');
    expect(document.body.textContent).not.toContain(PRIVATE);
  });
});

describe('CollaboratorsModal: ссылка для чтения при удалении соавтора', () => {
  const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await tick(); };
  // Кнопка «Убрать» есть и в строке участника, и в подтверждении: берём последнюю.
  const confirm = () => [...document.body.querySelectorAll('button')].filter((b) => b.textContent === 'Убрать').at(-1)!;

  it('предупреждает о замене ссылки и после удаления перечитывает книгу', async () => {
    removeCollaborator.mockResolvedValue(undefined);
    await mount([MEMBER], 'token-1');
    await click(buttonByText(/^Убрать$/)!);
    expect(document.body.textContent).toContain('Ссылка для чтения заменится: прежняя перестанет открываться.');
    const reads = getBook.mock.calls.length;
    await click(confirm());
    expect(removeCollaborator).toHaveBeenCalledWith('book-1', 'u1');
    expect(getBook.mock.calls.length).toBeGreaterThan(reads);
    expect(document.body.textContent).toContain('Ссылка для чтения заменена. Новую скопируйте в боковой панели книги.');
  });

  it('не стирает показанную ссылку-приглашение: второй раз её не получить', async () => {
    removeCollaborator.mockResolvedValue(undefined);
    inviteCollaborator.mockResolvedValue({ link: 'https://avtorstudio.com/invite/abc', emailed: false });
    await mount([MEMBER], 'token-1');
    await click(buttonByText(/Получить ссылку без письма/)!);
    await click(buttonByText(/^Убрать$/)!);
    await click(confirm());
    expect(q<HTMLInputElement>('input[aria-label="Ссылка-приглашение"]')?.value).toBe('https://avtorstudio.com/invite/abc');
    expect(document.body.textContent).toContain('Ссылка для чтения заменена.');
  });

  it('перечитывает книгу при открытии: ссылку могли создать на другом устройстве', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(QUERY_KEYS.book('book-1'), { id: 'book-1', share_token: null });
    await mount([MEMBER], 'token-1', client);
    await click(buttonByText(/^Убрать$/)!);
    expect(document.body.textContent).toContain('Ссылка для чтения заменится');
  });

  it('без ссылки для чтения о ней не говорит', async () => {
    removeCollaborator.mockResolvedValue(undefined);
    await mount([MEMBER]);
    await click(buttonByText(/^Убрать$/)!);
    expect(document.body.textContent).not.toContain('Ссылка для чтения');
    await click(confirm());
    expect(document.body.textContent).not.toContain('Ссылка для чтения');
  });
});

it('после «Убрать» фокус на соседней строке, после последней — в поле почты (B-70)', async () => {
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
  await mount([MEMBER, PENDING]);
  const remove = async (name: RegExp, rest: CollaboratorEntry[]) => {
    await act(async () => { const b = buttonByText(name)!; b.focus(); b.click(); });
    await settle();
    listCollaborators.mockResolvedValue(rest);
    await act(async () => { [...document.body.querySelectorAll<HTMLElement>('.confirm-dialog button')].at(-1)!.click(); });
    await settle();
  };
  await remove(/^Убрать$/, [PENDING]);
  expect(document.activeElement?.textContent).toBe('Отозвать');
  await remove(/^Отозвать$/, []);
  expect(document.activeElement?.id).toBe('collab-email');
});
