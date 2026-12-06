import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildReceipt,
  classifyRefundCreate,
  fetchOpKey,
  fetchOpState,
  newInvId,
  parseAmount,
} from './robokassa.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const xml = (result: number, state?: number, opKey?: string) =>
  `<OperationStateResponse><Result><Code>${result}</Code></Result>` +
  (state === undefined ? '' : `<State><Code>${state}</Code></State>`) +
  (opKey ? `<Info><OpKey>${opKey}</OpKey></Info>` : '') +
  `</OperationStateResponse>`;

const okResponse = (body: string) => new Response(body, { status: 200 });

describe('parseAmount', () => {
  it('парсит числа и строки с точкой', () => {
    expect(parseAmount(299)).toBe(299);
    expect(parseAmount(299.5)).toBe(299.5);
    expect(parseAmount('299')).toBe(299);
    expect(parseAmount('299.00')).toBe(299);
    expect(parseAmount('299.50')).toBe(299.5);
    expect(parseAmount('  3490.99  ')).toBe(3490.99);
  });

  it('корректно обрабатывает суммы с запятой (русская локаль / ввод пользователя)', () => {
    expect(parseAmount('299,00')).toBe(299);
    expect(parseAmount('299,50')).toBe(299.5);
    expect(parseAmount('1990,99')).toBe(1990.99);
    expect(parseAmount('0,5')).toBe(0.5);
  });

  it('возвращает NaN для невалидных данных', () => {
    expect(Number.isNaN(parseAmount('abc'))).toBe(true);
    expect(Number.isNaN(parseAmount(''))).toBe(true);
    expect(Number.isNaN(parseAmount(null as unknown as string))).toBe(true);
    expect(Number.isNaN(parseAmount(undefined as unknown as string))).toBe(true);
    expect(Number.isNaN(parseAmount(Infinity))).toBe(true);
  });
});

describe('buildReceipt', () => {
  it('одна позиция: услуга, полная оплата, без НДС', () => {
    const { json } = buildReceipt('Pro на месяц', '299.00');
    expect(JSON.parse(json)).toEqual({
      items: [{
        name: 'Pro на месяц',
        quantity: 1,
        sum: 299,
        payment_method: 'full_payment',
        payment_object: 'service',
        tax: 'none',
      }],
    });
  });

  it('поддерживает сумму с запятой в buildReceipt', () => {
    const { json } = buildReceipt('Pro на месяц', '299,50');
    expect(JSON.parse(json).items[0].sum).toBe(299.5);
  });

  it('email добавляется только если передан', () => {
    expect(JSON.parse(buildReceipt('x', '1').json)).not.toHaveProperty('email');
    expect(JSON.parse(buildReceipt('x', '1', null).json)).not.toHaveProperty('email');
    expect(JSON.parse(buildReceipt('x', '1', 'a@b.ru').json).email).toBe('a@b.ru');
  });

  it('синтетический адрес Telegram/VK в Receipt не попадает', () => {
    expect(JSON.parse(buildReceipt('x', '1', 'tg_1@telegram.local').json)).not.toHaveProperty('email');
    expect(JSON.parse(buildReceipt('x', '1', 'not-an-email').json)).not.toHaveProperty('email');
  });

  it('encoded = encodeURIComponent(json), json не кодирован', () => {
    const { json, encoded } = buildReceipt('Pro', '10.50', 'a@b.ru');
    expect(encoded).toBe(encodeURIComponent(json));
    expect(json).toContain('"name":"Pro"');
    expect(decodeURIComponent(encoded)).toBe(json);
  });
});

describe('newInvId', () => {
  it('Date.now() + три цифры суффикса, только цифры', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    expect(newInvId(7)).toBe('1700000000000007');
    expect(newInvId(123)).toBe('1700000000000123');
  });

  it('случайный суффикс — всегда ровно 3 цифры', () => {
    for (let i = 0; i < 50; i++) expect(newInvId()).toMatch(/^\d{13}\d{3}$/);
  });
});

describe('fetchOpState', () => {
  it('разбирает Result, State и OpKey', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse(xml(0, 100, 'KEY-123'))));
    expect(await fetchOpState('shop', '42', 'pw2')).toEqual({ resultCode: 0, stateCode: 100, opKey: 'KEY-123' });
  });

  it('оплата не картой: OpKey нет — null в поле, состояние разобрано', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse(xml(0, 100))));
    expect(await fetchOpState('shop', '42', 'pw2')).toEqual({ resultCode: 0, stateCode: 100, opKey: null });
  });

  it('операции нет (Result != 0): resultCode разобран, state null', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse(xml(3))));
    expect(await fetchOpState('shop', '42', 'pw2')).toEqual({ resultCode: 3, stateCode: null, opKey: null });
  });

  it('мусор вместо XML — все поля null, не исключение', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse('<html>oops</html>')));
    expect(await fetchOpState('shop', '42', 'pw2')).toEqual({ resultCode: null, stateCode: null, opKey: null });
  });

  it('запрос подписан MD5(login:invId:password2), параметры закодированы', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse(xml(0, 100)));
    vi.stubGlobal('fetch', fetchMock);
    await fetchOpState('my shop', '42', 'pw2');
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.origin + url.pathname).toBe('https://auth.robokassa.ru/Merchant/WebService/Service.asmx/OpStateExt');
    expect(url.searchParams.get('MerchantLogin')).toBe('my shop');
    expect(url.searchParams.get('InvoiceID')).toBe('42');
    expect(url.searchParams.get('Signature')).toBe('de6be8af3afa8584daa45faa563aa4ab');
  });

  it('HTTP-ошибка при одной попытке — null', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 500 })));
    expect(await fetchOpState('shop', '42', 'pw2')).toBeNull();
  });

  it('сетевой сбой — null, не исключение', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')));
    expect(await fetchOpState('shop', '42', 'pw2')).toBeNull();
  });

  it('повторяет, пока не появится OpKey', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(okResponse(xml(0, 50)))
      .mockResolvedValueOnce(okResponse(xml(0, 100, 'K')));
    vi.stubGlobal('fetch', fetchMock);
    const p = fetchOpState('shop', '42', 'pw2', 3);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await p).toEqual({ resultCode: 0, stateCode: 100, opKey: 'K' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('fetchOpKey', () => {
  it('возвращает OpKey', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse(xml(0, 100, 'KEY'))));
    expect(await fetchOpKey('shop', '42', 'pw2', 1)).toBe('KEY');
  });

  it('нет ключа или нет ответа — null', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse(xml(0, 100))));
    expect(await fetchOpKey('shop', '42', 'pw2', 1)).toBeNull();
  });
});

describe('classifyRefundCreate', () => {
  it('success + requestId — возврат создан', () => {
    expect(classifyRefundCreate({ success: true, message: null as unknown as string, requestId: 'r-1' }))
      .toEqual({ kind: 'created', requestId: 'r-1' });
  });

  it('NotEnoughOperationFunds — возврат по OpKey уже создан', () => {
    expect(classifyRefundCreate({ success: false, message: 'NotEnoughOperationFunds', requestId: null }))
      .toEqual({ kind: 'already_created' });
  });

  it('прочие отказы — rejected с текстом', () => {
    expect(classifyRefundCreate({ success: false, message: 'InvalidToken', requestId: null }))
      .toEqual({ kind: 'rejected', message: 'InvalidToken' });
  });

  it('Refund error 8401 в message или в raw — на балансе не хватает денег', () => {
    expect(classifyRefundCreate({ success: false, message: 'Refund error 8401', requestId: null }))
      .toEqual({ kind: 'insufficient_balance' });
    expect(classifyRefundCreate({}, 'Refund error 8401')).toEqual({ kind: 'insufficient_balance' });
  });
});
