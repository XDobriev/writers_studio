// Характеризация подписей Робокассы. Функции legacy* — дословные копии inline-кода,
// который был в create-payment-url, billing-scheduler и robokassa-webhook ДО выноса в
// _shared/robokassaClient.ts. Золотые значения (GOLDEN) получены из них и закреплены
// литералами: любое расхождение подписи, URL или решения о проверке — ломает деньги.
import { describe, expect, it } from 'vitest';
import { md5hex, timingSafeEqual } from './crypto.ts';
import { buildReceipt } from './robokassa.ts';
import { CHECKOUT_URL, RECURRING_URL, buildSignatureString, createRobokassaClient } from './robokassaClient.ts';

// ---------- legacy: create-payment-url/index.ts (до рефакторинга) ----------
type Receipt = { json: string; encoded: string };

function legacyCheckout(a: {
  merchantLogin: string; password1: string; isTestMode: boolean; plan: string; userId: string;
  outSum: string; invId: string; description: string; receipt: Receipt; sendRecurring: boolean;
}): { sigString: string; signature: string; url: string } {
  const { merchantLogin, password1, isTestMode, plan, outSum, invId, receipt, sendRecurring } = a;
  const user = { id: a.userId };
  const DESCRIPTIONS: Record<string, string> = { [plan]: a.description };
  const sigString = `${merchantLogin}:${outSum}:${invId}:${receipt.json}:${password1}:Shp_plan=${plan}:Shp_user_id=${user.id}`;
  const signature = md5hex(sigString);

  const params = new URLSearchParams({
    MerchantLogin:  merchantLogin,
    OutSum:         outSum,
    InvId:          invId,
    Description:    DESCRIPTIONS[plan],
    SignatureValue: signature,
    IsTest:         isTestMode ? '1' : '0',
    Shp_plan:       plan,
    Shp_user_id:    user.id,
    ...(sendRecurring ? { Recurring: 'true' } : {}),
  });

  const url = `https://auth.robokassa.ru/Merchant/Index.aspx?${params.toString()}&Receipt=${receipt.encoded}`;
  return { sigString, signature, url };
}

// ---------- legacy: billing-scheduler/index.ts (до рефакторинга) ----------
function legacyRecurring(a: {
  merchantLogin: string; password1: string; isTestMode: boolean; shpPlan: string; userId: string;
  outSum: string; invId: string; description: string; previousInvId: string; receipt: Receipt;
}): { signature: string; body: string } {
  const { merchantLogin, password1, isTestMode, shpPlan, outSum, invId, description, receipt } = a;
  const p = { user_id: a.userId, recurring_inv_id: a.previousInvId };
  const signature = md5hex(`${merchantLogin}:${outSum}:${invId}:${receipt.json}:${password1}:Shp_plan=${shpPlan}:Shp_user_id=${p.user_id}`);
  const body = new URLSearchParams({
    MerchantLogin:     merchantLogin,
    InvId:             invId,
    OutSum:            outSum,
    Description:       description,
    PreviousInvoiceID: p.recurring_inv_id,
    SignatureValue:    signature,
    IsTest:            isTestMode ? '1' : '0',
    Shp_plan:          shpPlan,
    Shp_user_id:       p.user_id,
  });
  return { signature, body: `${body.toString()}&Receipt=${receipt.encoded}` };
}

// ---------- legacy: robokassa-webhook/index.ts (до рефакторинга) ----------
// OutSum:InvId:Password2:Shp_param1=val1:… (Shp_* по алфавиту)
function legacyBuildSignatureString(outSum: string, invId: string, password2: string, shp: Record<string, string>): string {
  const shpParts = Object.entries(shp).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`);
  return [outSum, invId, password2, ...shpParts].join(':');
}

type WebhookDecision = 'missing_params' | 'bad_sign' | 'ok';

/** Участок обработчика от разбора тела до сравнения подписи (без обращений к БД). */
function legacyWebhook(rawBody: string, password2: string): { decision: WebhookDecision; expectedSig: string | null } {
  const params = new URLSearchParams(rawBody);
  const outSum         = params.get('OutSum') ?? '';
  const invId          = params.get('InvId') ?? '';
  const signatureValue = params.get('SignatureValue') ?? '';
  const shpPlan        = params.get('Shp_plan') ?? '';
  const shpUserId      = params.get('Shp_user_id') ?? '';

  if (!outSum || !invId || !signatureValue || !shpPlan || !shpUserId) {
    return { decision: 'missing_params', expectedSig: null };
  }

  const expectedSig = md5hex(legacyBuildSignatureString(outSum, invId, password2, { Shp_plan: shpPlan, Shp_user_id: shpUserId }));
  if (!timingSafeEqual(expectedSig.toLowerCase(), signatureValue.toLowerCase())) {
    return { decision: 'bad_sign', expectedSig };
  }
  return { decision: 'ok', expectedSig };
}

// ---------- входные данные ----------
const LOGIN = 'avtorstudio';
const USER_A = '3f2b8c1e-7a4d-4e9b-9c55-0d1a2b3c4d5e';
const USER_B = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';

type CheckoutCase = {
  name: string; isTestMode: boolean; plan: string; userId: string; outSum: string; invId: string;
  description: string; email?: string | null; sendRecurring: boolean; password1: string;
};

const CHECKOUT_CASES: CheckoutCase[] = [
  { name: 'pro боевой, рекуррент', isTestMode: false, plan: 'pro', userId: USER_A, outSum: '490.00', invId: '1796000000123',
    description: 'Подписка Pro — Авторская студия', email: 'reader@example.com', sendRecurring: true, password1: 'LivePass1_xYz' },
  { name: 'pro_annual боевой без рекуррента, без email', isTestMode: false, plan: 'pro_annual', userId: USER_B, outSum: '4900.00', invId: '1796000000456',
    description: 'Подписка Pro (год) — Авторская студия', email: null, sendRecurring: false, password1: 'LivePass1_xYz' },
  { name: 'lifetime тест-режим, дробная сумма', isTestMode: true, plan: 'lifetime', userId: USER_A, outSum: '1.5', invId: '1796000000789',
    description: 'Lifetime — Авторская студия', email: 'a+b@example.com', sendRecurring: false, password1: 'TestPass1_abc' },
  { name: 'pro тест-режим, рекуррент, сумма из BILLING_TEST_AMOUNT', isTestMode: true, plan: 'pro', userId: USER_B, outSum: '10', invId: '1796000001000',
    description: 'Подписка Pro — Авторская студия', email: 'telegram_1@users.local', sendRecurring: true, password1: 'TestPass1_abc' },
  { name: 'спецсимволы в названии: кавычки, &, +, пробелы, %', isTestMode: false, plan: 'pro', userId: USER_A, outSum: '490.00', invId: '1796000001001',
    description: 'Подписка "Pro" & Co + 100% \'книга\' = «авторам»?', email: 'x@y.ru', sendRecurring: true, password1: 'P@ss:w0rd%&+ ' },
];

const RECURRING_CASES = [
  { name: 'pro боевой', isTestMode: false, shpPlan: 'pro', userId: USER_A, outSum: '490.00', invId: '1796000002001',
    description: 'Подписка Pro — Авторская студия', previousInvId: '1796000000123', email: 'reader@example.com', password1: 'LivePass1_xYz' },
  { name: 'pro_annual боевой, ранняя цена', isTestMode: false, shpPlan: 'pro_annual', userId: USER_B, outSum: '3900.00', invId: '1796000002002',
    description: 'Подписка Pro (год) — Авторская студия', previousInvId: '1796000000456', email: null, password1: 'LivePass1_xYz' },
  { name: 'тест-режим, сумма 1.5', isTestMode: true, shpPlan: 'pro', userId: USER_A, outSum: '1.5', invId: '1796000002003',
    description: 'Подписка Pro — Авторская студия', previousInvId: '1796000000789', email: 'a&b@example.com', password1: 'TestPass1_abc' },
  { name: 'спецсимволы в названии', isTestMode: false, shpPlan: 'pro', userId: USER_B, outSum: '490.00', invId: '1796000002004',
    description: 'Pro "кавычки" & + % пробелы', previousInvId: '1796000000123', email: null, password1: 'P@ss:w0rd%&+ ' },
];

const PASSWORD2 = 'LivePass2_qWe';
const sign = (outSum: string, invId: string, plan: string, userId: string, pwd = PASSWORD2) =>
  md5hex(`${outSum}:${invId}:${pwd}:Shp_plan=${plan}:Shp_user_id=${userId}`);

const okSig = sign('490.00', '1796000000123', 'pro', USER_A);
const form = (pairs: [string, string][]) => new URLSearchParams(pairs).toString();

const WEBHOOK_CASES: { name: string; body: string }[] = [
  { name: 'валидная, порядок Робокассы', body: form([['OutSum', '490.00'], ['InvId', '1796000000123'], ['EMail', 'a@b.ru'], ['SignatureValue', okSig], ['Shp_plan', 'pro'], ['Shp_user_id', USER_A]]) },
  { name: 'валидная, Shp_ в обратном порядке', body: form([['Shp_user_id', USER_A], ['Shp_plan', 'pro'], ['SignatureValue', okSig], ['InvId', '1796000000123'], ['OutSum', '490.00']]) },
  { name: 'подпись в верхнем регистре', body: form([['OutSum', '490.00'], ['InvId', '1796000000123'], ['SignatureValue', okSig.toUpperCase()], ['Shp_plan', 'pro'], ['Shp_user_id', USER_A]]) },
  { name: 'подпись в смешанном регистре', body: form([['OutSum', '490.00'], ['InvId', '1796000000123'], ['SignatureValue', okSig.slice(0, 10).toUpperCase() + okSig.slice(10)], ['Shp_plan', 'pro'], ['Shp_user_id', USER_A]]) },
  { name: 'подпись с пробелом по краям', body: form([['OutSum', '490.00'], ['InvId', '1796000000123'], ['SignatureValue', ` ${okSig} `], ['Shp_plan', 'pro'], ['Shp_user_id', USER_A]]) },
  { name: 'ключи параметров в другом регистре (outsum, shp_plan)', body: form([['outsum', '490.00'], ['InvId', '1796000000123'], ['SignatureValue', okSig], ['shp_plan', 'pro'], ['Shp_user_id', USER_A]]) },
  { name: 'лишний Shp_ параметр (не входит в подпись по-старому)', body: form([['OutSum', '490.00'], ['InvId', '1796000000123'], ['SignatureValue', okSig], ['Shp_plan', 'pro'], ['Shp_user_id', USER_A], ['Shp_extra', 'zzz']]) },
  { name: 'лишний Shp_ параметр, подпись посчитана С ним', body: form([['OutSum', '490.00'], ['InvId', '1796000000123'], ['SignatureValue', md5hex(`490.00:1796000000123:${PASSWORD2}:Shp_extra=zzz:Shp_plan=pro:Shp_user_id=${USER_A}`)], ['Shp_plan', 'pro'], ['Shp_user_id', USER_A], ['Shp_extra', 'zzz']]) },
  { name: 'неверная подпись', body: form([['OutSum', '490.00'], ['InvId', '1796000000123'], ['SignatureValue', 'deadbeefdeadbeefdeadbeefdeadbeef'], ['Shp_plan', 'pro'], ['Shp_user_id', USER_A]]) },
  { name: 'подпись от другого пароля (тестового)', body: form([['OutSum', '490.00'], ['InvId', '1796000000123'], ['SignatureValue', sign('490.00', '1796000000123', 'pro', USER_A, 'TestPass2_zzz')], ['Shp_plan', 'pro'], ['Shp_user_id', USER_A]]) },
  { name: 'сумма подменена', body: form([['OutSum', '1.00'], ['InvId', '1796000000123'], ['SignatureValue', okSig], ['Shp_plan', 'pro'], ['Shp_user_id', USER_A]]) },
  { name: 'план подменён', body: form([['OutSum', '490.00'], ['InvId', '1796000000123'], ['SignatureValue', okSig], ['Shp_plan', 'lifetime'], ['Shp_user_id', USER_A]]) },
  { name: 'пользователь подменён', body: form([['OutSum', '490.00'], ['InvId', '1796000000123'], ['SignatureValue', okSig], ['Shp_plan', 'pro'], ['Shp_user_id', USER_B]]) },
  { name: 'сумма в формате 490.000000 (как шлёт Робокасса)', body: form([['OutSum', '490.000000'], ['InvId', '1796000000123'], ['SignatureValue', sign('490.000000', '1796000000123', 'pro', USER_A)], ['Shp_plan', 'pro'], ['Shp_user_id', USER_A]]) },
  { name: 'нет OutSum', body: form([['InvId', '1796000000123'], ['SignatureValue', okSig], ['Shp_plan', 'pro'], ['Shp_user_id', USER_A]]) },
  { name: 'нет InvId', body: form([['OutSum', '490.00'], ['SignatureValue', okSig], ['Shp_plan', 'pro'], ['Shp_user_id', USER_A]]) },
  { name: 'нет SignatureValue', body: form([['OutSum', '490.00'], ['InvId', '1796000000123'], ['Shp_plan', 'pro'], ['Shp_user_id', USER_A]]) },
  { name: 'нет Shp_plan', body: form([['OutSum', '490.00'], ['InvId', '1796000000123'], ['SignatureValue', okSig], ['Shp_user_id', USER_A]]) },
  { name: 'нет Shp_user_id', body: form([['OutSum', '490.00'], ['InvId', '1796000000123'], ['SignatureValue', okSig], ['Shp_plan', 'pro']]) },
  { name: 'пустое тело', body: '' },
  { name: 'пустая подпись', body: form([['OutSum', '490.00'], ['InvId', '1796000000123'], ['SignatureValue', ''], ['Shp_plan', 'pro'], ['Shp_user_id', USER_A]]) },
];

// ---------- золотые значения ----------
const GOLDEN = {
  "checkout": [
    {
      "sigString": "avtorstudio:490.00:1796000000123:{\"items\":[{\"name\":\"Подписка Pro — Авторская студия\",\"quantity\":1,\"sum\":490,\"payment_method\":\"full_payment\",\"payment_object\":\"service\",\"tax\":\"none\"}],\"email\":\"reader@example.com\"}:LivePass1_xYz:Shp_plan=pro:Shp_user_id=3f2b8c1e-7a4d-4e9b-9c55-0d1a2b3c4d5e",
      "signature": "70fe1761f991ea7fab333f2f2898ec6e",
      "url": "https://auth.robokassa.ru/Merchant/Index.aspx?MerchantLogin=avtorstudio&OutSum=490.00&InvId=1796000000123&Description=%D0%9F%D0%BE%D0%B4%D0%BF%D0%B8%D1%81%D0%BA%D0%B0+Pro+%E2%80%94+%D0%90%D0%B2%D1%82%D0%BE%D1%80%D1%81%D0%BA%D0%B0%D1%8F+%D1%81%D1%82%D1%83%D0%B4%D0%B8%D1%8F&SignatureValue=70fe1761f991ea7fab333f2f2898ec6e&IsTest=0&Shp_plan=pro&Shp_user_id=3f2b8c1e-7a4d-4e9b-9c55-0d1a2b3c4d5e&Recurring=true&Receipt=%7B%22items%22%3A%5B%7B%22name%22%3A%22%D0%9F%D0%BE%D0%B4%D0%BF%D0%B8%D1%81%D0%BA%D0%B0%20Pro%20%E2%80%94%20%D0%90%D0%B2%D1%82%D0%BE%D1%80%D1%81%D0%BA%D0%B0%D1%8F%20%D1%81%D1%82%D1%83%D0%B4%D0%B8%D1%8F%22%2C%22quantity%22%3A1%2C%22sum%22%3A490%2C%22payment_method%22%3A%22full_payment%22%2C%22payment_object%22%3A%22service%22%2C%22tax%22%3A%22none%22%7D%5D%2C%22email%22%3A%22reader%40example.com%22%7D"
    },
    {
      "sigString": "avtorstudio:4900.00:1796000000456:{\"items\":[{\"name\":\"Подписка Pro (год) — Авторская студия\",\"quantity\":1,\"sum\":4900,\"payment_method\":\"full_payment\",\"payment_object\":\"service\",\"tax\":\"none\"}]}:LivePass1_xYz:Shp_plan=pro_annual:Shp_user_id=a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11",
      "signature": "16a581f1810c1e444d4fbe5362063c2f",
      "url": "https://auth.robokassa.ru/Merchant/Index.aspx?MerchantLogin=avtorstudio&OutSum=4900.00&InvId=1796000000456&Description=%D0%9F%D0%BE%D0%B4%D0%BF%D0%B8%D1%81%D0%BA%D0%B0+Pro+%28%D0%B3%D0%BE%D0%B4%29+%E2%80%94+%D0%90%D0%B2%D1%82%D0%BE%D1%80%D1%81%D0%BA%D0%B0%D1%8F+%D1%81%D1%82%D1%83%D0%B4%D0%B8%D1%8F&SignatureValue=16a581f1810c1e444d4fbe5362063c2f&IsTest=0&Shp_plan=pro_annual&Shp_user_id=a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11&Receipt=%7B%22items%22%3A%5B%7B%22name%22%3A%22%D0%9F%D0%BE%D0%B4%D0%BF%D0%B8%D1%81%D0%BA%D0%B0%20Pro%20(%D0%B3%D0%BE%D0%B4)%20%E2%80%94%20%D0%90%D0%B2%D1%82%D0%BE%D1%80%D1%81%D0%BA%D0%B0%D1%8F%20%D1%81%D1%82%D1%83%D0%B4%D0%B8%D1%8F%22%2C%22quantity%22%3A1%2C%22sum%22%3A4900%2C%22payment_method%22%3A%22full_payment%22%2C%22payment_object%22%3A%22service%22%2C%22tax%22%3A%22none%22%7D%5D%7D"
    },
    {
      "sigString": "avtorstudio:1.5:1796000000789:{\"items\":[{\"name\":\"Lifetime — Авторская студия\",\"quantity\":1,\"sum\":1.5,\"payment_method\":\"full_payment\",\"payment_object\":\"service\",\"tax\":\"none\"}],\"email\":\"a+b@example.com\"}:TestPass1_abc:Shp_plan=lifetime:Shp_user_id=3f2b8c1e-7a4d-4e9b-9c55-0d1a2b3c4d5e",
      "signature": "f5e7c09601015ef5cccd43a58eb4eeb9",
      "url": "https://auth.robokassa.ru/Merchant/Index.aspx?MerchantLogin=avtorstudio&OutSum=1.5&InvId=1796000000789&Description=Lifetime+%E2%80%94+%D0%90%D0%B2%D1%82%D0%BE%D1%80%D1%81%D0%BA%D0%B0%D1%8F+%D1%81%D1%82%D1%83%D0%B4%D0%B8%D1%8F&SignatureValue=f5e7c09601015ef5cccd43a58eb4eeb9&IsTest=1&Shp_plan=lifetime&Shp_user_id=3f2b8c1e-7a4d-4e9b-9c55-0d1a2b3c4d5e&Receipt=%7B%22items%22%3A%5B%7B%22name%22%3A%22Lifetime%20%E2%80%94%20%D0%90%D0%B2%D1%82%D0%BE%D1%80%D1%81%D0%BA%D0%B0%D1%8F%20%D1%81%D1%82%D1%83%D0%B4%D0%B8%D1%8F%22%2C%22quantity%22%3A1%2C%22sum%22%3A1.5%2C%22payment_method%22%3A%22full_payment%22%2C%22payment_object%22%3A%22service%22%2C%22tax%22%3A%22none%22%7D%5D%2C%22email%22%3A%22a%2Bb%40example.com%22%7D"
    },
    {
      "sigString": "avtorstudio:10:1796000001000:{\"items\":[{\"name\":\"Подписка Pro — Авторская студия\",\"quantity\":1,\"sum\":10,\"payment_method\":\"full_payment\",\"payment_object\":\"service\",\"tax\":\"none\"}]}:TestPass1_abc:Shp_plan=pro:Shp_user_id=a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11",
      "signature": "1d22375ecebe60370231206fc09a268c",
      "url": "https://auth.robokassa.ru/Merchant/Index.aspx?MerchantLogin=avtorstudio&OutSum=10&InvId=1796000001000&Description=%D0%9F%D0%BE%D0%B4%D0%BF%D0%B8%D1%81%D0%BA%D0%B0+Pro+%E2%80%94+%D0%90%D0%B2%D1%82%D0%BE%D1%80%D1%81%D0%BA%D0%B0%D1%8F+%D1%81%D1%82%D1%83%D0%B4%D0%B8%D1%8F&SignatureValue=1d22375ecebe60370231206fc09a268c&IsTest=1&Shp_plan=pro&Shp_user_id=a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11&Recurring=true&Receipt=%7B%22items%22%3A%5B%7B%22name%22%3A%22%D0%9F%D0%BE%D0%B4%D0%BF%D0%B8%D1%81%D0%BA%D0%B0%20Pro%20%E2%80%94%20%D0%90%D0%B2%D1%82%D0%BE%D1%80%D1%81%D0%BA%D0%B0%D1%8F%20%D1%81%D1%82%D1%83%D0%B4%D0%B8%D1%8F%22%2C%22quantity%22%3A1%2C%22sum%22%3A10%2C%22payment_method%22%3A%22full_payment%22%2C%22payment_object%22%3A%22service%22%2C%22tax%22%3A%22none%22%7D%5D%7D"
    },
    {
      "sigString": "avtorstudio:490.00:1796000001001:{\"items\":[{\"name\":\"Подписка \\\"Pro\\\" & Co + 100% 'книга' = «авторам»?\",\"quantity\":1,\"sum\":490,\"payment_method\":\"full_payment\",\"payment_object\":\"service\",\"tax\":\"none\"}],\"email\":\"x@y.ru\"}:P@ss:w0rd%&+ :Shp_plan=pro:Shp_user_id=3f2b8c1e-7a4d-4e9b-9c55-0d1a2b3c4d5e",
      "signature": "8dad4f731946c327b729289c2027f7bd",
      "url": "https://auth.robokassa.ru/Merchant/Index.aspx?MerchantLogin=avtorstudio&OutSum=490.00&InvId=1796000001001&Description=%D0%9F%D0%BE%D0%B4%D0%BF%D0%B8%D1%81%D0%BA%D0%B0+%22Pro%22+%26+Co+%2B+100%25+%27%D0%BA%D0%BD%D0%B8%D0%B3%D0%B0%27+%3D+%C2%AB%D0%B0%D0%B2%D1%82%D0%BE%D1%80%D0%B0%D0%BC%C2%BB%3F&SignatureValue=8dad4f731946c327b729289c2027f7bd&IsTest=0&Shp_plan=pro&Shp_user_id=3f2b8c1e-7a4d-4e9b-9c55-0d1a2b3c4d5e&Recurring=true&Receipt=%7B%22items%22%3A%5B%7B%22name%22%3A%22%D0%9F%D0%BE%D0%B4%D0%BF%D0%B8%D1%81%D0%BA%D0%B0%20%5C%22Pro%5C%22%20%26%20Co%20%2B%20100%25%20'%D0%BA%D0%BD%D0%B8%D0%B3%D0%B0'%20%3D%20%C2%AB%D0%B0%D0%B2%D1%82%D0%BE%D1%80%D0%B0%D0%BC%C2%BB%3F%22%2C%22quantity%22%3A1%2C%22sum%22%3A490%2C%22payment_method%22%3A%22full_payment%22%2C%22payment_object%22%3A%22service%22%2C%22tax%22%3A%22none%22%7D%5D%2C%22email%22%3A%22x%40y.ru%22%7D"
    }
  ],
  "recurring": [
    {
      "signature": "5bd2230a2519341dcf9508fd3f030378",
      "body": "MerchantLogin=avtorstudio&InvId=1796000002001&OutSum=490.00&Description=%D0%9F%D0%BE%D0%B4%D0%BF%D0%B8%D1%81%D0%BA%D0%B0+Pro+%E2%80%94+%D0%90%D0%B2%D1%82%D0%BE%D1%80%D1%81%D0%BA%D0%B0%D1%8F+%D1%81%D1%82%D1%83%D0%B4%D0%B8%D1%8F&PreviousInvoiceID=1796000000123&SignatureValue=5bd2230a2519341dcf9508fd3f030378&IsTest=0&Shp_plan=pro&Shp_user_id=3f2b8c1e-7a4d-4e9b-9c55-0d1a2b3c4d5e&Receipt=%7B%22items%22%3A%5B%7B%22name%22%3A%22%D0%9F%D0%BE%D0%B4%D0%BF%D0%B8%D1%81%D0%BA%D0%B0%20Pro%20%E2%80%94%20%D0%90%D0%B2%D1%82%D0%BE%D1%80%D1%81%D0%BA%D0%B0%D1%8F%20%D1%81%D1%82%D1%83%D0%B4%D0%B8%D1%8F%22%2C%22quantity%22%3A1%2C%22sum%22%3A490%2C%22payment_method%22%3A%22full_payment%22%2C%22payment_object%22%3A%22service%22%2C%22tax%22%3A%22none%22%7D%5D%2C%22email%22%3A%22reader%40example.com%22%7D"
    },
    {
      "signature": "2a00685de7235d2cbd1e3e147d83b93c",
      "body": "MerchantLogin=avtorstudio&InvId=1796000002002&OutSum=3900.00&Description=%D0%9F%D0%BE%D0%B4%D0%BF%D0%B8%D1%81%D0%BA%D0%B0+Pro+%28%D0%B3%D0%BE%D0%B4%29+%E2%80%94+%D0%90%D0%B2%D1%82%D0%BE%D1%80%D1%81%D0%BA%D0%B0%D1%8F+%D1%81%D1%82%D1%83%D0%B4%D0%B8%D1%8F&PreviousInvoiceID=1796000000456&SignatureValue=2a00685de7235d2cbd1e3e147d83b93c&IsTest=0&Shp_plan=pro_annual&Shp_user_id=a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11&Receipt=%7B%22items%22%3A%5B%7B%22name%22%3A%22%D0%9F%D0%BE%D0%B4%D0%BF%D0%B8%D1%81%D0%BA%D0%B0%20Pro%20(%D0%B3%D0%BE%D0%B4)%20%E2%80%94%20%D0%90%D0%B2%D1%82%D0%BE%D1%80%D1%81%D0%BA%D0%B0%D1%8F%20%D1%81%D1%82%D1%83%D0%B4%D0%B8%D1%8F%22%2C%22quantity%22%3A1%2C%22sum%22%3A3900%2C%22payment_method%22%3A%22full_payment%22%2C%22payment_object%22%3A%22service%22%2C%22tax%22%3A%22none%22%7D%5D%7D"
    },
    {
      "signature": "2d77e56d7f9102656834925a4e1795b1",
      "body": "MerchantLogin=avtorstudio&InvId=1796000002003&OutSum=1.5&Description=%D0%9F%D0%BE%D0%B4%D0%BF%D0%B8%D1%81%D0%BA%D0%B0+Pro+%E2%80%94+%D0%90%D0%B2%D1%82%D0%BE%D1%80%D1%81%D0%BA%D0%B0%D1%8F+%D1%81%D1%82%D1%83%D0%B4%D0%B8%D1%8F&PreviousInvoiceID=1796000000789&SignatureValue=2d77e56d7f9102656834925a4e1795b1&IsTest=1&Shp_plan=pro&Shp_user_id=3f2b8c1e-7a4d-4e9b-9c55-0d1a2b3c4d5e&Receipt=%7B%22items%22%3A%5B%7B%22name%22%3A%22%D0%9F%D0%BE%D0%B4%D0%BF%D0%B8%D1%81%D0%BA%D0%B0%20Pro%20%E2%80%94%20%D0%90%D0%B2%D1%82%D0%BE%D1%80%D1%81%D0%BA%D0%B0%D1%8F%20%D1%81%D1%82%D1%83%D0%B4%D0%B8%D1%8F%22%2C%22quantity%22%3A1%2C%22sum%22%3A1.5%2C%22payment_method%22%3A%22full_payment%22%2C%22payment_object%22%3A%22service%22%2C%22tax%22%3A%22none%22%7D%5D%2C%22email%22%3A%22a%26b%40example.com%22%7D"
    },
    {
      "signature": "79bd04087edb3033b07d232674455b86",
      "body": "MerchantLogin=avtorstudio&InvId=1796000002004&OutSum=490.00&Description=Pro+%22%D0%BA%D0%B0%D0%B2%D1%8B%D1%87%D0%BA%D0%B8%22+%26+%2B+%25+%D0%BF%D1%80%D0%BE%D0%B1%D0%B5%D0%BB%D1%8B&PreviousInvoiceID=1796000000123&SignatureValue=79bd04087edb3033b07d232674455b86&IsTest=0&Shp_plan=pro&Shp_user_id=a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11&Receipt=%7B%22items%22%3A%5B%7B%22name%22%3A%22Pro%20%5C%22%D0%BA%D0%B0%D0%B2%D1%8B%D1%87%D0%BA%D0%B8%5C%22%20%26%20%2B%20%25%20%D0%BF%D1%80%D0%BE%D0%B1%D0%B5%D0%BB%D1%8B%22%2C%22quantity%22%3A1%2C%22sum%22%3A490%2C%22payment_method%22%3A%22full_payment%22%2C%22payment_object%22%3A%22service%22%2C%22tax%22%3A%22none%22%7D%5D%7D"
    }
  ],
  "webhook": [
    {
      "decision": "ok",
      "expectedSig": "4de2c12e642a18a9807c7bd35b784eed"
    },
    {
      "decision": "ok",
      "expectedSig": "4de2c12e642a18a9807c7bd35b784eed"
    },
    {
      "decision": "ok",
      "expectedSig": "4de2c12e642a18a9807c7bd35b784eed"
    },
    {
      "decision": "ok",
      "expectedSig": "4de2c12e642a18a9807c7bd35b784eed"
    },
    {
      "decision": "bad_sign",
      "expectedSig": "4de2c12e642a18a9807c7bd35b784eed"
    },
    {
      "decision": "missing_params",
      "expectedSig": null
    },
    {
      "decision": "ok",
      "expectedSig": "4de2c12e642a18a9807c7bd35b784eed"
    },
    {
      "decision": "bad_sign",
      "expectedSig": "4de2c12e642a18a9807c7bd35b784eed"
    },
    {
      "decision": "bad_sign",
      "expectedSig": "4de2c12e642a18a9807c7bd35b784eed"
    },
    {
      "decision": "bad_sign",
      "expectedSig": "4de2c12e642a18a9807c7bd35b784eed"
    },
    {
      "decision": "bad_sign",
      "expectedSig": "6be2609c581789805880574e8d601a10"
    },
    {
      "decision": "bad_sign",
      "expectedSig": "89fbd563c57846b6c74a8150abe44a56"
    },
    {
      "decision": "bad_sign",
      "expectedSig": "23aa2d6d27bf8ca74fc195f8fd00eb46"
    },
    {
      "decision": "ok",
      "expectedSig": "dd4a3c0ef169a4bf922938de42cf5588"
    },
    {
      "decision": "missing_params",
      "expectedSig": null
    },
    {
      "decision": "missing_params",
      "expectedSig": null
    },
    {
      "decision": "missing_params",
      "expectedSig": null
    },
    {
      "decision": "missing_params",
      "expectedSig": null
    },
    {
      "decision": "missing_params",
      "expectedSig": null
    },
    {
      "decision": "missing_params",
      "expectedSig": null
    },
    {
      "decision": "missing_params",
      "expectedSig": null
    }
  ]
} as const;

describe('legacy: create-payment-url (золотые значения)', () => {
  CHECKOUT_CASES.forEach((c, i) => {
    it(c.name, () => {
      const receipt = buildReceipt(c.description, c.outSum, c.email);
      const out = legacyCheckout({ merchantLogin: LOGIN, ...c, receipt });
      expect(out).toEqual(GOLDEN.checkout[i]);
    });
  });
});

describe('legacy: billing-scheduler (золотые значения)', () => {
  RECURRING_CASES.forEach((c, i) => {
    it(c.name, () => {
      const receipt = buildReceipt(c.description, c.outSum, c.email);
      const out = legacyRecurring({ merchantLogin: LOGIN, ...c, receipt });
      expect(out).toEqual(GOLDEN.recurring[i]);
    });
  });
});

describe('legacy: robokassa-webhook (золотые значения)', () => {
  WEBHOOK_CASES.forEach((c, i) => {
    it(c.name, () => {
      expect(legacyWebhook(c.body, PASSWORD2)).toEqual(GOLDEN.webhook[i]);
    });
  });
});

// ---------- новый клиент == legacy ----------
describe('robokassaClient: эквивалентность legacy', () => {
  CHECKOUT_CASES.forEach((c, i) => {
    it(`checkoutUrl: ${c.name}`, () => {
      const receipt = buildReceipt(c.description, c.outSum, c.email);
      const client = createRobokassaClient({ merchantLogin: LOGIN, password1: c.password1, isTest: c.isTestMode });
      const url = client.checkoutUrl({
        outSum: c.outSum, invId: c.invId, description: c.description, plan: c.plan, userId: c.userId,
        receipt, recurring: c.sendRecurring,
      });
      expect(url).toBe(legacyCheckout({ merchantLogin: LOGIN, ...c, receipt }).url);
      expect(url).toBe(GOLDEN.checkout[i].url);
    });
  });

  RECURRING_CASES.forEach((c, i) => {
    it(`recurringBody: ${c.name}`, () => {
      const receipt = buildReceipt(c.description, c.outSum, c.email);
      const client = createRobokassaClient({ merchantLogin: LOGIN, password1: c.password1, isTest: c.isTestMode });
      const body = client.recurringBody({
        outSum: c.outSum, invId: c.invId, description: c.description, plan: c.shpPlan, userId: c.userId,
        receipt, previousInvId: c.previousInvId,
      });
      expect(body).toBe(legacyRecurring({ merchantLogin: LOGIN, ...c, receipt }).body);
      expect(body).toBe(GOLDEN.recurring[i].body);
    });
  });

  WEBHOOK_CASES.forEach((c, i) => {
    it(`verifyResult: ${c.name}`, () => {
      const client = createRobokassaClient({ password2: PASSWORD2, isTest: false });
      const params = new URLSearchParams(c.body);
      const outSum = params.get('OutSum') ?? '';
      const invId = params.get('InvId') ?? '';
      const signatureValue = params.get('SignatureValue') ?? '';
      const plan = params.get('Shp_plan') ?? '';
      const userId = params.get('Shp_user_id') ?? '';
      // Обработчик сначала отсекает пустые поля, и только потом проверяет подпись.
      const complete = !!(outSum && invId && signatureValue && plan && userId);
      const decision = !complete ? 'missing_params'
        : client.verifyResult({ outSum, invId, signatureValue, plan, userId }) ? 'ok' : 'bad_sign';
      expect(decision).toBe(legacyWebhook(c.body, PASSWORD2).decision);
      expect(decision).toBe(GOLDEN.webhook[i].decision);
    });
  });

  it('verifyResult без пароля #2 всегда отклоняет', () => {
    const client = createRobokassaClient({ isTest: false });
    expect(client.verifyResult({ outSum: '1', invId: '2', signatureValue: 'x', plan: 'pro', userId: 'u' })).toBe(false);
  });

  it('URL и подпись не зависят от режима, кроме IsTest', () => {
    const receipt = buildReceipt('x', '1.00', null);
    const base = { outSum: '1.00', invId: '1', description: 'x', plan: 'pro', userId: 'u', receipt, recurring: false };
    const live = createRobokassaClient({ merchantLogin: LOGIN, password1: 'p', isTest: false }).checkoutUrl(base);
    const test = createRobokassaClient({ merchantLogin: LOGIN, password1: 'p', isTest: true }).checkoutUrl(base);
    expect(live).toContain('IsTest=0');
    expect(test).toBe(live.replace('IsTest=0', 'IsTest=1'));
    expect(live.startsWith(`${CHECKOUT_URL}?`)).toBe(true);
  });

  it('адрес Recurring не изменился', () => {
    expect(RECURRING_URL).toBe('https://auth.robokassa.ru/Merchant/Recurring');
    expect(CHECKOUT_URL).toBe('https://auth.robokassa.ru/Merchant/Index.aspx');
  });
});

describe('buildSignatureString', () => {
  it('ResultURL: OutSum:InvId:Password2:Shp_… по алфавиту', () => {
    expect(buildSignatureString(['100.00', '42'], 'pass2', { Shp_user_id: 'u-1', Shp_plan: 'pro' }))
      .toBe('100.00:42:pass2:Shp_plan=pro:Shp_user_id=u-1');
  });

  it('checkout: MerchantLogin:OutSum:InvId:Receipt:Password1:Shp_…', () => {
    expect(buildSignatureString(['test_shop', '299.00', '1001', '{"items":[]}'], 'pass1', { Shp_plan: 'pro' }))
      .toBe('test_shop:299.00:1001:{"items":[]}:pass1:Shp_plan=pro');
  });

  it('MD5 по примеру из документации Робокассы', () => {
    const s = buildSignatureString(['100.000000', '450009'], 'password_2', { Shp_oplata: '1', Shp_login: 'Vasya' });
    expect(md5hex(s)).toBe('4adcef23deded52faef69a96efdf67e8');
  });
});

export { CHECKOUT_CASES, RECURRING_CASES, WEBHOOK_CASES, GOLDEN, LOGIN, PASSWORD2, legacyCheckout, legacyRecurring, legacyWebhook };
