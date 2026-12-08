import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { QUERY_KEYS } from '../lib/queries';
import { supabase } from '../lib/supabase';

export default function PaymentSuccess() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const invoice = searchParams.get('InvId') ?? '';
  const invoiceId = /^\d{1,19}$/.test(invoice) ? invoice : '';
  return <PaymentStatus key={JSON.stringify([user?.id, invoiceId])} userId={user?.id} invoiceId={invoiceId} />;
}

function PaymentStatus({ userId, invoiceId }: { userId: string | undefined; invoiceId: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [timedOut, setTimedOut] = useState(false);
  const { data: payment } = useQuery({
    queryKey: ['checkout-payment', userId, invoiceId],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('payments')
        .select('plan, confirmed_at, refunded_at, duplicate_reason, manual_refund_required')
        .eq('user_id', userId!)
        .eq('inv_id', invoiceId)
        .eq('source', 'checkout')
        .abortSignal(AbortSignal.any([signal, AbortSignal.timeout(10_000)]))
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: Boolean(userId && invoiceId),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: ({ state }) => state.data === null || state.data?.confirmed_at ? false : timedOut ? 5000 : 2000,
  });

  const confirmed = Boolean(payment?.confirmed_at && !payment.refunded_at && !payment.duplicate_reason && !payment.manual_refund_required);

  useEffect(() => {
    if (!userId || !confirmed) return;
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile(userId) });
  }, [confirmed, queryClient, userId]);

  useEffect(() => {
    const timer = setTimeout(() => setTimedOut(true), 30_000);
    return () => clearTimeout(timer);
  }, []);

  const state = !userId || !invoiceId || payment === null ? 'missing'
    : payment?.refunded_at || payment?.duplicate_reason ? 'unavailable'
    : payment?.manual_refund_required ? 'review'
    : confirmed ? 'success' : timedOut ? 'timeout' : 'checking';
  const planLabel = payment?.plan === 'lifetime' ? 'Lifetime' : 'Pro';

  return (
    <div style={{
      minHeight: '100dvh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
      background: 'var(--bg)',
    }}>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        style={{
          width: '100%',
          maxWidth: 400,
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 16,
        }}
      >
        {state === 'checking' && (
          <>
            <div
              role="img"
              aria-label="Активируем подписку…"
              style={{
                width: 48, height: 48, borderRadius: '50%',
                border: '3px solid var(--border)',
                borderTopColor: 'var(--accent)',
                animation: 'spin 0.9s linear infinite',
              }}
            />
            <p style={{ font: '500 var(--fs-lg) var(--font-ui)', color: 'var(--ink-2)', margin: 0 }}>
              Проверяем оплату…
            </p>
            <p style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-4)', margin: 0 }}>
              Это займёт несколько секунд
            </p>
          </>
        )}

        {state === 'success' && (
          <>
            <div style={{
              width: 56, height: 56, borderRadius: '50%',
              background: 'color-mix(in oklch, var(--ok) 12%, var(--bg))',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 'var(--fs-display-sm)',
            }}>
              ✓
            </div>
            <h1 style={{ font: '600 var(--fs-xl) var(--font-ui)', color: 'var(--ink)', margin: 0, letterSpacing: '-0.02em' }}>
              Добро пожаловать в {planLabel}!
            </h1>
            <p style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)', margin: 0 }}>
              Оплата тарифа подтверждена
            </p>
            <button
              className="btn btn--primary"
              style={{ height: 40, paddingInline: 28, fontSize: 'var(--fs-md)' }}
              onClick={() => navigate('/books')}
            >
              Начать писать
            </button>
          </>
        )}

        {(state === 'missing' || state === 'unavailable') && (
          <>
            <h1 style={{ font: '600 var(--fs-title) var(--font-ui)', color: 'var(--ink)', margin: 0 }}>
              {state === 'missing' ? 'Платёж не найден' : 'Платёж закрыт'}
            </h1>
            <button className="btn btn--primary" onClick={() => navigate('/books')}>
              Перейти в студию
            </button>
          </>
        )}

        {state === 'review' && (
          <>
            <h1 style={{ font: '600 var(--fs-title) var(--font-ui)', color: 'var(--ink)', margin: 0 }}>
              Платёж требует проверки
            </h1>
            <p style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)', margin: 0 }}>
              Оплата по счёту {invoiceId} получена. По вопросам возврата или активации обратитесь на{' '}
              <a href="mailto:support@avtorstudio.com" style={{ color: 'var(--accent)' }}>support@avtorstudio.com</a>.
            </p>
          </>
        )}

        {state === 'timeout' && (
          <>
            <div style={{ fontSize: 40 }}>🕐</div>
            <h1 style={{ font: '600 var(--fs-title) var(--font-ui)', color: 'var(--ink)', margin: 0 }}>
              Платёж обрабатывается
            </h1>
            <p style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)', margin: 0, maxWidth: 340 }}>
              Статус подписки обновится в течение нескольких минут.
              {' '}Номер заказа: <strong style={{ color: 'var(--ink-2)' }}>{invoiceId}</strong>.
              {' '}Если через 5 минут ничего не изменилось — напишите на{' '}
              <a href="mailto:support@avtorstudio.com" style={{ color: 'var(--accent)' }}>support@avtorstudio.com</a>.
            </p>
            <button
              className="btn btn--primary"
              style={{ height: 40, paddingInline: 24, fontSize: 'var(--fs-md)' }}
              onClick={() => navigate('/books')}
            >
              Перейти в студию
            </button>
          </>
        )}
      </div>
    </div>
  );
}
