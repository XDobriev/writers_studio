import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';

async function hexDigest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

const consentText = {
  pro: 'Согласен на контрольную оплату Pro за 1 ₽ с оформлением мандата. Автосписания в этом прогоне отключены.',
  lifetime: 'Согласен на контрольную разовую покупку Lifetime за 1 ₽.',
};

type VerificationPlan = keyof typeof consentText;

function getOffer(): { account: string; invoice: string; plan: VerificationPlan } | null {
  const values = new URLSearchParams(window.location.hash.slice(1));
  const account = values.get('account');
  const plan = values.get('plan');
  const invoice = values.get('invoice');
  const deadline = Date.parse(values.get('until') ?? '');
  if (window.location.origin !== 'https://avtorstudio.com' || !account || !invoice ||
      (plan !== 'pro' && plan !== 'lifetime') ||
      !Number.isFinite(deadline) || Date.now() >= deadline) return null;
  return { account, invoice, plan };
}

async function eligible() {
  const offer = getOffer();
  if (!offer) return null;
  const { data, error } = await supabase.auth.getUser();
  return !error && data.user && (await hexDigest(data.user.id)) === offer.account ? offer : null;
}

export default function RecurringCheck() {
  const [plan, setPlan] = useState<VerificationPlan | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('Проверяем аккаунт…');

  useEffect(() => {
    let mounted = true;
    eligible().then(offer => {
      if (!mounted) return;
      setPlan(offer?.plan ?? null);
      setMessage(offer ? '' : 'Предложение недоступно.');
    }).catch(() => { if (mounted) setMessage('Не удалось проверить аккаунт.'); });
    return () => { mounted = false; };
  }, []);

  async function openCheckout() {
    if (!consent || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const offer = await eligible();
      if (!offer || offer.plan !== plan) throw new Error('Предложение недоступно.');
      const { data, error } = await supabase.functions.invoke('create-payment-url', {
        body: { plan: offer.plan, consent: true, qa_upgrade: true },
      });
      if (error || typeof data?.url !== 'string') throw new Error('Не удалось подготовить контрольный счёт.');
      const url = new URL(data.url);
      const params = url.searchParams;
      if (url.origin !== 'https://auth.robokassa.ru' || url.pathname !== '/Merchant/Index.aspx' ||
          url.username || url.password || params.get('OutSum') !== '1.00' ||
          (offer.plan === 'pro' ? params.get('Recurring') !== 'true' : params.has('Recurring')) ||
          params.get('IsTest') !== '0' || params.get('Shp_plan') !== offer.plan ||
          await hexDigest(params.get('InvId') ?? '') !== offer.invoice) {
        throw new Error('Условия счёта изменились. Оплата остановлена.');
      }
      window.location.assign(url.href);
    } catch (error) {
      setBusy(false);
      setMessage(error instanceof Error ? error.message : 'Не удалось открыть оплату.');
    }
  }

  return (
    <main style={{ maxWidth: 500, margin: '12vh auto', padding: 24 }}>
      <Link to="/books">В студию</Link>
      {plan && <>
        <h1>{plan === 'pro' ? 'Контрольная оплата Pro' : 'Переход с Pro на Lifetime'}</h1>
        <p><label><input type="checkbox" checked={consent} disabled={busy}
          onChange={event => setConsent(event.currentTarget.checked)} /> {consentText[plan]}</label></p>
        <button type="button" className="btn btn--primary" disabled={!consent || busy} onClick={openCheckout}>
          {busy ? 'Открываем оплату…' : 'Перейти в Робокассу'}
        </button>
      </>}
      <p role="status">{message}</p>
    </main>
  );
}
