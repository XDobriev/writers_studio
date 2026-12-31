// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Offer from './Offer';

const { getLifetimeSlotsRemaining } = vi.hoisted(() => ({ getLifetimeSlotsRemaining: vi.fn() }));
vi.mock('../lib/profiles', () => ({ getLifetimeSlotsRemaining }));
vi.mock('../lib/usePageMeta', () => ({ usePageMeta: vi.fn() }));
vi.mock('../lib/useJsonLd', () => ({ useJsonLd: vi.fn(), breadcrumbJsonLd: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

async function renderOffer() {
  await act(async () => {
    root.render(<MemoryRouter><Offer /></MemoryRouter>);
  });
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.resetAllMocks();
});

const slotsText = () => host.querySelector('[data-testid="lifetime-slots"]')?.textContent ?? null;

it('показывает остаток мест Lifetime с правильным склонением', async () => {
  getLifetimeSlotsRemaining.mockResolvedValue(20);
  await renderOffer();
  expect(slotsText()).toBe('Сейчас осталось 20 мест.');
});

it('склоняет «место» для 1 и «места» для 2', async () => {
  getLifetimeSlotsRemaining.mockResolvedValue(1);
  await renderOffer();
  expect(slotsText()).toBe('Сейчас осталось 1 место.');
  act(() => root.unmount());
  root = createRoot(host);
  getLifetimeSlotsRemaining.mockResolvedValue(2);
  await renderOffer();
  expect(slotsText()).toBe('Сейчас осталось 2 места.');
});

it('сообщает, что места закончились', async () => {
  getLifetimeSlotsRemaining.mockResolvedValue(0);
  await renderOffer();
  expect(slotsText()).toBe('Места закончились.');
});

it('пока мест больше двадцати, называет только общее число', async () => {
  getLifetimeSlotsRemaining.mockResolvedValue(21);
  await renderOffer();
  expect(slotsText()).toBeNull();
  expect(host.textContent).toContain('Всего 50 мест.');
});

it('без данных называет общее число мест и не ломает оферту', async () => {
  getLifetimeSlotsRemaining.mockResolvedValue(null);
  await renderOffer();
  expect(slotsText()).toBeNull();
  expect(host.textContent).toContain('Всего 50 мест.');
});

it('при ошибке загрузки счётчика оферта по-прежнему отображается', async () => {
  getLifetimeSlotsRemaining.mockRejectedValue(new Error('network'));
  await renderOffer();
  expect(slotsText()).toBeNull();
  expect(host.textContent).toContain('Lifetime');
});

it('не обещает, что рукописи никуда не передаются: ссылается на Политику', async () => {
  getLifetimeSlotsRemaining.mockResolvedValue(null);
  await renderOffer();
  const clause = Array.from(host.querySelectorAll('p')).find((p) => p.textContent?.includes('не претендует на права на рукописи'));
  expect(clause?.textContent?.replace(/\s+/g, ' ')).toContain(
    'не передаёт их третьим лицам, кроме случаев, нужных для работы сервиса и описанных в Политике обработки персональных данных.',
  );
  expect(clause?.querySelector('a[href="/privacy"]')).not.toBeNull();
  expect(host.textContent).toContain('Редакция от 31 декабря 2026 г.');
  expect(host.textContent).toContain('безлимит статей энциклопедии');
});

it('обещает об истории версий то же, что делает prune_chapter_versions', async () => {
  getLifetimeSlotsRemaining.mockResolvedValue(null);
  await renderOffer();
  const text = host.textContent!.replace(/\s+/g, ' ');
  expect(text).toContain('автоматические копии за 30 дней, именованные версии — без ограничения срока');
  expect(text).toContain('при создании следующей автоматической копии у главы остаются 10 последних');
  expect(text).not.toContain('без лимита');
});

it('описывает паузу подписки: сроки, списание в конце и годовой план', async () => {
  getLifetimeSlotsRemaining.mockResolvedValue(20);
  await renderOffer();
  const text = host.textContent!.replace(/\s+/g, ' ');
  expect(text).toContain('на паузу на 1, 2 или 3 месяца');
  expect(text).toContain('в день окончания паузы с той же карты автоматически списывается стоимость месяца Pro');
  expect(text).toContain('Для годовой подписки пауза недоступна.');
});

it('сохраняет законные права на отказ от договора и возврат Lifetime', async () => {
  getLifetimeSlotsRemaining.mockResolvedValue(null);
  await renderOffer();
  const text = host.textContent!.replace(/\s+/g, ' ');
  expect(text).toContain('ст. 32 Закона РФ');
  expect(text).toContain('ст. 782 ГК РФ');
  expect(text).toContain('после 14 дней');
  expect(text).toContain('права пользователя не исключаются фактом активации тарифа');
  expect(text).not.toContain('26.1');
  expect(text).not.toContain('возврат не производится');
  expect(text).not.toContain('Максимальная ответственность');
  expect(text).not.toContain('Продолжение использования сервиса после');
});

it('ссылки внизу оферты берутся пальцем на 44 px', async () => {
  getLifetimeSlotsRemaining.mockResolvedValue(null);
  await renderOffer();
  const exit = [...host.querySelectorAll('a')].find((a) => a.textContent === '← На главную')!;
  expect([...exit.parentElement!.querySelectorAll('a')].map((a) => a.className)).toEqual(['tap-area', 'tap-area', 'tap-area']);
});
