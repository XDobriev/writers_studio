// Клиент Робокассы: ЕДИНСТВЕННАЯ реализация подписи и сборки запросов для
// create-payment-url (ссылка оплаты), billing-scheduler (дочернее списание Recurring)
// и robokassa-webhook (проверка ResultURL). Формулы — docs/features/payments.md.
//
// Клиент строится один раз из конфигурации, которую функция читает из env при входе
// (ROBOKASSA_MERCHANT_LOGIN, ROBOKASSA_IS_TEST, [TEST_]PASSWORD1/2 — имена и выбор
// пароля по тест-режиму остаются в самих функциях). Результаты байт-в-байт совпадают с
// прежним inline-кодом: это закреплено в robokassaClient.test.ts (legacy-эквивалентность).
// Изменения вступают в силу только после ручного деплоя функций (с разрешения владельца).
import { md5hex, timingSafeEqual } from './crypto.ts';

export const CHECKOUT_URL = 'https://auth.robokassa.ru/Merchant/Index.aspx';
export const RECURRING_URL = 'https://auth.robokassa.ru/Merchant/Recurring';

export interface RobokassaConfig {
  /** Нужен для checkout/Recurring; для проверки ResultURL не используется. */
  merchantLogin?: string;
  /** Пароль #1 — подпись ссылки оплаты и Recurring (уже trim-нутый, тестовый или боевой). */
  password1?: string;
  /** Пароль #2 — проверка ResultURL (уже trim-нутый, тестовый или боевой). */
  password2?: string;
  isTest: boolean;
}

/** Receipt как его отдаёт buildReceipt: json — в подпись, encoded — в параметр Receipt. */
export interface ReceiptParts {
  json: string;
  encoded: string;
}

export interface ChargeInput {
  outSum: string;
  invId: string;
  description: string;
  plan: string;
  userId: string;
  receipt: ReceiptParts;
}

export interface CheckoutInput extends ChargeInput {
  /** Флаг Recurring=true в ссылке (первый платёж подписки). */
  recurring: boolean;
}

export interface RecurringInput extends ChargeInput {
  /** InvId родительского платежа (profiles.recurring_inv_id); в подпись не входит. */
  previousInvId: string;
}

export interface ResultParams {
  outSum: string;
  invId: string;
  signatureValue: string;
  plan: string;
  userId: string;
}

/**
 * Строка подписи. Shp_* — по алфавиту имён (localeCompare, как у Робокассы).
 * Checkout/Recurring: MerchantLogin:OutSum:InvId:Receipt(raw JSON):Password1:Shp_…
 * ResultURL:          OutSum:InvId:Password2:Shp_…
 */
export function buildSignatureString(
  head: string[],
  password: string,
  shp: Record<string, string>,
): string {
  const shpParts = Object.entries(shp).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`);
  return [...head, password, ...shpParts].join(':');
}

export interface RobokassaClient {
  /** Ссылка оплаты: подписанная форма в query + Receipt в закодированном виде. */
  checkoutUrl(input: CheckoutInput): string;
  /** Тело POST application/x-www-form-urlencoded для Merchant/Recurring. */
  recurringBody(input: RecurringInput): string;
  /**
   * Подпись ResultURL. Учитываются только Shp_plan и Shp_user_id; регистр hex-подписи
   * не важен, пробелы не обрезаются. Пароль #2 не задан — всегда false.
   */
  verifyResult(params: ResultParams): boolean;
}

export function createRobokassaClient(config: RobokassaConfig): RobokassaClient {
  const { merchantLogin, password1, password2, isTest } = config;

  const signCharge = (c: ChargeInput): string => {
    if (!merchantLogin || !password1) throw new Error('[robokassa] merchantLogin/password1 не заданы');
    return md5hex(buildSignatureString(
      [merchantLogin, c.outSum, c.invId, c.receipt.json],
      password1,
      { Shp_plan: c.plan, Shp_user_id: c.userId },
    ));
  };

  return {
    checkoutUrl(input) {
      const params = new URLSearchParams({
        MerchantLogin:  merchantLogin as string,
        OutSum:         input.outSum,
        InvId:          input.invId,
        Description:    input.description,
        SignatureValue: signCharge(input),
        IsTest:         isTest ? '1' : '0',
        Shp_plan:       input.plan,
        Shp_user_id:    input.userId,
        ...(input.recurring ? { Recurring: 'true' } : {}),
      });
      return `${CHECKOUT_URL}?${params.toString()}&Receipt=${input.receipt.encoded}`;
    },

    recurringBody(input) {
      const body = new URLSearchParams({
        MerchantLogin:     merchantLogin as string,
        InvId:             input.invId,
        OutSum:            input.outSum,
        Description:       input.description,
        PreviousInvoiceID: input.previousInvId,
        SignatureValue:    signCharge(input),
        IsTest:            isTest ? '1' : '0',
        Shp_plan:          input.plan,
        Shp_user_id:       input.userId,
      });
      return `${body.toString()}&Receipt=${input.receipt.encoded}`;
    },

    verifyResult(p) {
      if (!password2) return false;
      const expected = md5hex(buildSignatureString(
        [p.outSum, p.invId],
        password2,
        { Shp_plan: p.plan, Shp_user_id: p.userId },
      ));
      return timingSafeEqual(expected.toLowerCase(), p.signatureValue.toLowerCase());
    },
  };
}
