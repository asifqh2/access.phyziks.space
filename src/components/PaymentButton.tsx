'use client';

// src/components/PaymentButton.tsx
//
// Payment button supporting Razorpay checkout.

import { useState, useEffect, useRef } from 'react';
import { useUser } from '@clerk/nextjs';
import { useRouter } from 'next/navigation';
import { Loader2, AlertCircle } from 'lucide-react';
import { formatPrice } from '@/lib/region';
import type { PlanData } from '@/types/lms';
import type { ScopeSelection } from '@/components/ScopePicker';

// ── Types ─────────────────────────────────────────────────────────────────────

interface RazorpayOptions {
  key:         string;
  amount:      number;
  currency:    string;
  order_id:    string;
  name:        string;
  description: string;
  prefill:     { name?: string; email?: string };
  theme:       { color: string };
  handler:     (response: RazorpaySuccessResponse) => void;
  modal:       { ondismiss: () => void };
}
interface RazorpaySuccessResponse {
  razorpay_order_id:   string;
  razorpay_payment_id: string;
  razorpay_signature:  string;
}
interface RazorpayInstance { open: () => void }
declare global {
  interface Window {
    Razorpay?: new (o: RazorpayOptions) => RazorpayInstance;
  }
}

interface PaymentButtonProps {
  plan: Pick<PlanData, 'id' | 'name' | 'pricePaise' | 'currency' | 'durationDays' | 'isPermanent' | 'scopeType' | 'description' | 'metadata'>;
  chapterId?:   string;
  chapterName?: string;
  subjectId?:   string;
  subjectName?: string;
  label?:       string;
  className?:   string;
}

interface AppliedPromo {
  code: string;
  discountPercent: number;
  discountPaise: number;
  finalAmountPaise: number;
}

// ── SDK loaders ───────────────────────────────────────────────────────────────

function loadRazorpaySDK(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.Razorpay) { resolve(); return; }
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Failed to load Razorpay SDK.'));
    document.body.appendChild(s);
  });
}

const POPUP_W = 560;
const POPUP_H = 680;

// ── Component ─────────────────────────────────────────────────────────────────

export default function PaymentButton({
  plan,
  chapterId,
  subjectId,
  label,
  className,
}: PaymentButtonProps) {
  const { user, isSignedIn, isLoaded } = useUser();
  const router = useRouter();

  const [loading,         setLoading]         = useState(false);
  const [error,           setError]           = useState('');
  const [promoCode,       setPromoCode]       = useState('');
  const [appliedPromo,    setAppliedPromo]    = useState<AppliedPromo | null>(null);
  const [promoError,      setPromoError]      = useState('');
  const [checkingPromo,   setCheckingPromo]   = useState(false);

  const pendingScopeRef = useRef<{
    classId?:    string;
    chapterId?:  string;
    subjectId?:  string;
    subjectIds?: string[];
    chapterIds?: string[];
  } | undefined>(undefined);

  const popupRef = useRef<Window | null>(null);

  const buttonLabel      = label ?? `Pay ${formatPrice(plan.pricePaise)}`;
  const defaultClassName = 'w-full inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-3 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 disabled:cursor-not-allowed transition-colors';

  async function applyPromoCode() {
    setPromoError('');
    setAppliedPromo(null);
    if (!promoCode.trim()) {
      setPromoError('Enter a promo code.');
      return;
    }

    setCheckingPromo(true);
    try {
      const res = await fetch('/api/promos/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: promoCode, planId: plan.id }),
      });
      const data = await res.json() as AppliedPromo & { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Unable to validate promo code.');
      setAppliedPromo(data);
      setPromoCode(data.code);
    } catch (err) {
      setPromoError(err instanceof Error ? err.message : 'Unable to validate promo code.');
    } finally {
      setCheckingPromo(false);
    }
  }

  const needsPicker =
    (plan.scopeType === 'CHAPTER'      && !chapterId) ||
    (plan.scopeType === 'SUBJECT'      && !subjectId) ||
    (plan.scopeType === 'CONFIGURABLE' && !subjectId) ||
    plan.scopeType === 'CHAPTER_COMBO' ||
    plan.scopeType === 'COMPLETE';

  // Only close the popup on unmount if payment is NOT in progress.
  // Without this guard, React StrictMode's double-mount or any parent re-render
  // closes the popup before the user finishes selecting.
  useEffect(() => {
    return () => {
      // Don't close if the popup is still being used (opener reference is live)
      const popup = popupRef.current;
      if (popup && popup.closed === false) {
        // Notify it to cancel so PaymentButton loading state resets
        try {
          popup.postMessage({ type: 'SCOPE_CANCELLED' }, window.location.origin);
        } catch { /* cross-origin or already closed */ }
        popup.close();
      }
    };
  }, []);

  // ── Scope picker ──────────────────────────────────────────────────────────

  function openScopePicker() {
    setLoading(true);
    const left = Math.round(window.screenX + (window.outerWidth  - POPUP_W) / 2);
    const top  = Math.round(window.screenY + (window.outerHeight - POPUP_H) / 2);

    const url = `/scope-picker?${new URLSearchParams({
      scopeType: plan.scopeType,
      planName:  plan.name,
      planId:    plan.id,
      ...(plan.scopeType === 'CHAPTER_COMBO' && plan.metadata
        ? { maxChapters: String((plan.metadata as Record<string, unknown>).chapterCount ?? 5) }
        : {}),
    }).toString()}`;

    const popup = window.open(url, 'scope_picker', `width=${POPUP_W},height=${POPUP_H},left=${left},top=${top},resizable=yes,scrollbars=yes`);
    if (!popup) { setError('Please allow popups for this site to continue.'); setLoading(false); return; }
    popupRef.current = popup;

    function handleMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      const msg = event.data as { type: string; selection?: ScopeSelection };

      if (msg.type === 'SCOPE_CONFIRMED' && msg.selection) {
        window.removeEventListener('message', handleMessage);
        clearInterval(pollId);
        popupRef.current = null;
        pendingScopeRef.current = {
          classId:    msg.selection.classId,
          chapterId:  msg.selection.chapterId,
          subjectId:  msg.selection.subjectId ?? msg.selection.subjectIds?.[0],
          subjectIds: msg.selection.subjectIds,
          chapterIds: msg.selection.chapterIds,
        };
        void startPayment(pendingScopeRef.current);
      } else if (msg.type === 'SCOPE_CANCELLED') {
        window.removeEventListener('message', handleMessage);
        clearInterval(pollId);
        popupRef.current = null;
        setLoading(false);
      }
    }

    window.addEventListener('message', handleMessage);
    const pollId = setInterval(() => {
      if (popup.closed) {
        clearInterval(pollId);
        window.removeEventListener('message', handleMessage);
        popupRef.current = null;
        setLoading(false);
      }
    }, 400);
  }

  // ── Payment ───────────────────────────────────────────────────────────────

  async function startPayment(scope?: {
    classId?:    string;
    chapterId?:  string;
    subjectId?:  string;
    subjectIds?: string[];
    chapterIds?: string[];
  }) {
    setError('');
    setLoading(true);

    try {
      const res = await fetch('/api/orders/create', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planId:  plan.id,
          gateway: 'razorpay',
          ...(appliedPromo ? { promoCode: appliedPromo.code } : {}),
          ...(scope?.classId    ? { classId:    scope.classId    } : {}),
          ...(scope?.chapterId  ? { chapterId:  scope.chapterId  } : chapterId  ? { chapterId  } : {}),
          ...(scope?.subjectId  ? { subjectId:  scope.subjectId  } : subjectId  ? { subjectId  } : {}),
          ...(scope?.subjectIds ? { subjectIds: scope.subjectIds } : {}),
          ...(scope?.chapterIds ? { chapterIds: scope.chapterIds } : {}),
        }),
      });

      const data = await res.json() as {
        gateway?:          string;
        razorpayOrderId?:  string;
        amount?:           number;
        currency?:         string;
        keyId?:            string;
        paymentSessionId?: string;
        orderId?:          string;
        appId?:            string;
        ok?:               boolean;
        redirectTo?:       string;
        error?:            string;
      };

      if (!res.ok) throw new Error(data.error ?? 'Failed to create payment order.');

      if (data.gateway === 'free' && data.ok) {
        router.push(data.redirectTo ?? '/dashboard?payment=success');
        return;
      }

      // ── Razorpay ───────────────────────────────────────────────────────────
      if (data.gateway === 'razorpay') {
        if (!data.razorpayOrderId) throw new Error('Failed to create Razorpay order.');
        await loadRazorpaySDK();
        if (!window.Razorpay) throw new Error('Razorpay SDK failed to initialise. Please refresh.');

        const rzp = new window.Razorpay({
          key:         data.keyId ?? '',
          amount:      data.amount ?? plan.pricePaise,
          currency:    data.currency ?? 'INR',
          order_id:    data.razorpayOrderId,
          name:        'Phyziks',
          description: plan.name,
          prefill: {
            name:  user?.fullName ?? undefined,
            email: user?.primaryEmailAddress?.emailAddress ?? undefined,
          },
          theme: { color: '#4f46e5' },
          handler: async (response: RazorpaySuccessResponse) => {
            try {
              const vRes  = await fetch('/api/payments/verify', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  razorpay_order_id:   response.razorpay_order_id,
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_signature:  response.razorpay_signature,
                }),
              });
              const vData = await vRes.json() as { ok?: boolean; redirectTo?: string; error?: string };
              if (!vRes.ok || !vData.ok) throw new Error(vData.error ?? 'Verification failed.');
              router.push(vData.redirectTo ?? '/dashboard?payment=success');
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Verification failed. Contact support.');
              setLoading(false);
            }
          },
          modal: { ondismiss: () => { setLoading(false); } },
        });
        rzp.open();
        return;
      }

      throw new Error('Unknown gateway in server response.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment failed. Please try again.');
      setLoading(false);
    }
  }

  // ── Handlers ──────────────────────────────────────────────────────────────

  function handleClick() {
    setError('');
    if (!isLoaded) return;
    if (promoCode.trim() && !appliedPromo) {
      setPromoError('Apply the promo code before continuing.');
      return;
    }
    if (!isSignedIn) {
      router.push(`/sign-in?redirect_url=${encodeURIComponent(window.location.href)}`);
      return;
    }
    if (needsPicker) {
      openScopePicker();
    } else {
      void startPayment();
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <>
      <div className="mb-2 space-y-1.5">
        <div className="flex gap-2">
          <input
            type="text"
            value={promoCode}
            onChange={(event) => {
              setPromoCode(event.target.value.toUpperCase());
              setAppliedPromo(null);
              setPromoError('');
            }}
            placeholder="Promo code"
            aria-label={`Promo code for ${plan.name}`}
            className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase text-slate-900 placeholder:normal-case placeholder:text-slate-400"
            disabled={loading || checkingPromo}
          />
          <button
            type="button"
            onClick={applyPromoCode}
            disabled={loading || checkingPromo}
            className="rounded-lg border border-indigo-200 px-3 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-60"
          >
            {checkingPromo ? 'Checking…' : appliedPromo ? 'Applied' : 'Apply'}
          </button>
        </div>
        {appliedPromo && (
          <p className="text-xs font-medium text-emerald-700">
            {appliedPromo.discountPercent}% off — save {formatPrice(appliedPromo.discountPaise)}. Pay {formatPrice(appliedPromo.finalAmountPaise)}.
          </p>
        )}
        {promoError && <p role="alert" className="text-xs text-red-600">{promoError}</p>}
      </div>
      <button
        type="button"
        onClick={handleClick}
        disabled={!isLoaded || loading}
        className={className ?? defaultClassName}
        aria-label={buttonLabel}
      >
        {(!isLoaded || loading) ? <Loader2 className="h-4 w-4 animate-spin" /> : buttonLabel}
      </button>
      {error && (
        <div role="alert" className="mt-2 flex items-center gap-1.5 text-sm text-red-600">
          <AlertCircle className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
          {error}
        </div>
      )}
    </>
  );
}
