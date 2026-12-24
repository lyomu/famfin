import { formatDate } from '../format';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  billingInvoices,
  billingPayment,
  billingPlans,
  retryPayment,
  setCancellation,
  setRenewal,
  subscribe,
} from '../api/billing';
import type { BillingStatus, Payment, Plan } from '../api/billing';
import { errorText } from '../api/client';
import { PageHeader, Card, ErrorState, FormField, Modal, Skeleton, kes } from '../components/ui';

export function BillingPage({ hid, status }: { hid: string; status: BillingStatus }) {
  const qc = useQueryClient();
  const plans = useQuery({ queryKey: ['billing-plans', hid], queryFn: billingPlans, retry: false });
  const invoices = useQuery({
    queryKey: ['billing-invoices', hid],
    queryFn: billingInvoices,
    enabled: status.canManageBilling,
    retry: false,
  });
  const [plan, setPlan] = useState<Plan['code']>('monthly');
  const [phone, setPhone] = useState('');
  const [paymentId, setPaymentId] = useState<string | null>(status.pendingPaymentId);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [pollStart, setPollStart] = useState<number | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [confirmCancel, setConfirmCancel] = useState<boolean | null>(null);
  useEffect(() => {
    setPaymentId(status.pendingPaymentId);
    setPayment(null);
    setPollStart(null);
    setAttempts(0);
    setPhone('');
    setError('');
    setMessage('');
    setConfirmCancel(null);
  }, [hid]);
  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['billing', hid] }),
      qc.invalidateQueries({ queryKey: ['billing-invoices', hid] }),
      qc.invalidateQueries({ queryKey: ['me'] }),
    ]);
  };
  useEffect(() => {
    if (status.pendingPaymentId) setPaymentId(status.pendingPaymentId);
  }, [status.pendingPaymentId]);
  useEffect(() => {
    if (!paymentId || pollStart === null || attempts >= 12 || Date.now() - pollStart > 120000)
      return;
    const timer = setTimeout(
      () => {
        void billingPayment(paymentId)
          .then(async (result) => {
            setPayment(result);
            if (result.status === 'succeeded' || result.status === 'failed') {
              setPollStart(null);
              await refresh();
            } else setAttempts((n) => n + 1);
          })
          .catch((e: unknown) => {
            setError(errorText(e));
            setPollStart(null);
          });
      },
      Math.min(2000 * (attempts + 1), 12000),
    );
    return () => clearTimeout(timer);
  }, [paymentId, pollStart, attempts, hid]);
  const start = async (operation: 'subscribe' | 'retry') => {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const result =
        operation === 'subscribe'
          ? await subscribe(plan, phone, crypto.randomUUID())
          : await retryPayment(crypto.randomUUID());
      setPayment(result);
      setPaymentId(result.id);
      setPollStart(Date.now());
      setAttempts(0);
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const changeRenewal = async (optIn: boolean) => {
    setBusy(true);
    setError('');
    try {
      await setRenewal(optIn, phone || undefined);
      setMessage(
        optIn
          ? 'Renewal prompts enabled. Each STK request needs your approval.'
          : 'Renewal prompts disabled.',
      );
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    if (confirmCancel === null) return;
    setBusy(true);
    setError('');
    try {
      await setCancellation(confirmCancel, crypto.randomUUID());
      setMessage(
        confirmCancel ? 'Cancellation scheduled for the period end.' : 'Cancellation cleared.',
      );
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      setConfirmCancel(null);
    }
  };
  return (
    <div className="page active">
      <PageHeader title="Billing" description="Manage your FamFin household subscription." />
      {status.providerMode !== 'none' && (
        <p className="notice" role="status">
          {status.providerMode === 'fake'
            ? 'Local fake provider — no real charge'
            : 'Sandbox — no real charge'}
        </p>
      )}
      {status.providerMode === 'none' && (
        <p className="notice" role="status">
          Billing is not configured in this environment. No payment prompt can be sent.
        </p>
      )}
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      <Card>
        <h2>Subscription</h2>
        <p>
          State: <strong>{status.entitlement?.status ?? 'unavailable'}</strong>
        </p>
        <p>Trial ends: {formatDate(status.entitlement?.trialEndsAt)}</p>
        <p>Paid through: {formatDate(status.entitlement?.currentPeriodEnd)}</p>
        {status.entitlement?.status === 'past_due' && (
          <p>Read only during the 3 day grace period.</p>
        )}
      </Card>
      {plans.isLoading && <Skeleton />}
      {plans.isError && <ErrorState error={plans.error} retry={() => void plans.refetch()} />}
      {status.canManageBilling && (
        <>
          <Card>
            <h2>Choose a plan</h2>
            <p>
              FamFin collects its subscription fee only. Household bill payments remain records. We
              never store your M-Pesa PIN.
            </p>
            {plans.data?.map((p) => (
              <label key={p.code} className="billing-plan-option">
                <input
                  type="radio"
                  name="billing-plan"
                  checked={plan === p.code}
                  onChange={() => setPlan(p.code)}
                />{' '}
                {p.code === 'monthly' ? 'Monthly' : 'Annual'} — {kes(p.amount)} / {p.periodDays}{' '}
                days
              </label>
            ))}
            <div className="billing-form">
              <FormField
                label="Billing mobile number"
                error={
                  phone && !/^(?:0[17]\d{8}|\+?254[17]\d{8})$/.test(phone.replace(/[\s-]/g, ''))
                    ? 'Enter a Kenyan mobile number.'
                    : undefined
                }
              >
                {(id, errorId) => (
                  <input
                    id={id}
                    aria-describedby={errorId}
                    className="input"
                    inputMode="tel"
                    autoComplete="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="0712345678"
                  />
                )}
              </FormField>
              <button
                className="btn"
                disabled={
                  busy ||
                  status.providerMode === 'none' ||
                  !plans.data ||
                  !phone ||
                  !!status.pendingPaymentId ||
                  !/^(?:0[17]\d{8}|\+?254[17]\d{8})$/.test(phone.replace(/[\s-]/g, ''))
                }
                onClick={() => void start('subscribe')}
              >
                Request M-Pesa prompt
              </button>
            </div>
            <p className="sub">
              Approve each STK prompt on your phone. Access starts only after FamFin verifies the
              payment.
            </p>
          </Card>
          {paymentId && (
            <Card>
              <h2>Check your phone</h2>
              <p role="status">
                Payment {payment?.status ?? 'pending'}
                {payment?.status === 'succeeded'
                  ? ' — verified and paid.'
                  : '. Awaiting independent verification.'}
              </p>
              {pollStart === null && payment?.status !== 'succeeded' && (
                <>
                  <p>
                    Automatic checking paused. You can check again or retry after a confirmed
                    failure.
                  </p>
                  <button
                    className="btn secondary"
                    onClick={() => {
                      setPollStart(Date.now());
                      setAttempts(0);
                    }}
                  >
                    Check again
                  </button>
                </>
              )}
              {payment?.status === 'failed' && (
                <button
                  className="btn secondary"
                  disabled={busy}
                  onClick={() => void start('retry')}
                >
                  Retry payment
                </button>
              )}
            </Card>
          )}
          <Card>
            <h2>Renewal prompts</h2>
            <p>
              Renewal prompts are sent only with your consent and a saved billing number. Every
              prompt still needs approval on your phone.
            </p>
            <p>Saved number: {status.billingPhoneMasked ?? 'none'}</p>
            <label>
              <input
                type="checkbox"
                checked={status.renewalOptIn}
                disabled={busy}
                onChange={(e) => void changeRenewal(e.target.checked)}
              />{' '}
              Enable renewal reminders and a prompt when this period ends
            </label>
          </Card>
          {status.entitlement?.currentPeriodEnd && (
            <Card>
              <h2>Cancellation</h2>
              <p>Paid access continues until {formatDate(status.entitlement.currentPeriodEnd)}.</p>
              <button
                className="btn secondary"
                disabled={busy}
                onClick={() => setConfirmCancel(!status.entitlement!.cancelAtPeriodEnd)}
              >
                {status.entitlement.cancelAtPeriodEnd
                  ? 'Undo cancellation'
                  : 'Cancel at period end'}
              </button>
            </Card>
          )}
          <Card>
            <h2>Invoices and payments</h2>
            {invoices.isLoading && <Skeleton />}
            {invoices.isError && (
              <ErrorState error={invoices.error} retry={() => void invoices.refetch()} />
            )}
            {invoices.data?.items.length === 0 && <p>No invoices yet.</p>}
            {invoices.data?.items.map((i) => (
              <article key={i.id} className="listrow">
                <strong>
                  {i.planCode} · {kes(i.amount)}
                </strong>
                <p>
                  {i.status} · {formatDate(i.createdAt)}
                </p>
                {i.attempts.map((a) => (
                  <p key={a.id}>
                    Payment {a.status} · {a.msisdnMasked}
                    {a.receiptMasked ? ` · receipt ${a.receiptMasked}` : ''}
                  </p>
                ))}
              </article>
            ))}
          </Card>
        </>
      )}
      {confirmCancel !== null && (
        <Modal
          title={confirmCancel ? 'Cancel subscription?' : 'Undo cancellation?'}
          onClose={() => setConfirmCancel(null)}
        >
          <p>
            {confirmCancel
              ? 'Your paid access lasts until the current period ends. Renewal prompts will stop.'
              : 'Your subscription will continue until the period ends.'}
          </p>
          <button className="btn" disabled={busy} onClick={() => void cancel()}>
            Confirm
          </button>
          <button className="btn secondary" onClick={() => setConfirmCancel(null)}>
            Keep current setting
          </button>
        </Modal>
      )}
    </div>
  );
}
