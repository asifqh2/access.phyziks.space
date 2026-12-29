'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useSession, useUser } from '@clerk/nextjs';
import { CalendarPlus, Trash2 } from 'lucide-react';
import {
  AdminBookingSlot,
  bookingRequest,
  formatBookingTime,
  isBookingApiConfigured,
  parseBookingTime,
} from '@/lib/booking-api';

export default function AdminBookingsPage() {
  const { isLoaded: isUserLoaded, user } = useUser();
  const { isLoaded: isSessionLoaded, session } = useSession();
  const isConfigured = isBookingApiConfigured();
  const getToken = useCallback(
    () => session?.getToken() ?? Promise.resolve(null),
    [session],
  );
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [slots, setSlots] = useState<AdminBookingSlot[]>([]);
  const [startValue, setStartValue] = useState('');
  const [endValue, setEndValue] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const ready = isUserLoaded && isSessionLoaded;

  const loadData = useCallback(async () => {
    if (!user) return;
    setError('');

    try {
      const result = await bookingRequest<{ slots: AdminBookingSlot[] }>(
        getToken,
        '/admin',
      );
      setIsAdmin(true);
      setSlots(result.slots);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load booking data.');
      setIsAdmin(false);
    }
  }, [getToken, user]);

  useEffect(() => {
    if (!ready) return;
    if (!user) {
      setLoading(false);
      setIsAdmin(false);
      return;
    }
    if (!isConfigured) {
      setError('Booking is not configured. Please contact the site administrator.');
      setIsAdmin(false);
      setLoading(false);
      return;
    }

    let active = true;
    void loadData().finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [isConfigured, loadData, ready, user]);

  async function addSlot(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isConfigured) return;
    setError('');
    setNotice('');

    const start = parseBookingTime(startValue);
    const end = parseBookingTime(endValue);
    if (!start || !end || end <= start || start <= new Date()) {
      setError('Enter a future start and end time. The end must be after the start.');
      return;
    }

    setSaving(true);
    try {
      await bookingRequest(getToken, '/slots', {
        method: 'POST',
        body: JSON.stringify({ startAt: start.toISOString(), endAt: end.toISOString() }),
      });

      setStartValue('');
      setEndValue('');
      setNotice('Slot added.');
      await loadData();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not add the slot.');
    } finally {
      setSaving(false);
    }
  }

  async function removeSlot(slotId: string) {
    if (!isConfigured) return;
    setError('');
    setNotice('');
    try {
      await bookingRequest(getToken, `/slots/${encodeURIComponent(slotId)}`, {
        method: 'DELETE',
      });
      setNotice('Slot removed.');
      await loadData();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not remove the slot.');
    }
  }

  if (!ready || loading) {
    return <main className="mx-auto max-w-5xl px-4 py-16 text-center text-slate-600">Loading booking management...</main>;
  }

  if (!user || isAdmin === false) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-16">
        <h1 className="text-2xl font-bold text-slate-900">Booking administration</h1>
        <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">
          {error || 'You do not have permission to manage booking slots.'}
        </p>
      </main>
    );
  }

  return (
    <main className="min-h-[70vh] bg-slate-50 px-4 py-10 sm:py-14">
      <div className="mx-auto max-w-5xl">
        <p className="mb-2 text-sm font-semibold uppercase tracking-wide text-indigo-600">Admin</p>
        <h1 className="text-3xl font-bold text-slate-900">Booking management</h1>
        <p className="mt-2 text-slate-600">Create dated slots and review the student’s question. Times use UAE Time (GST, UTC+4).</p>

        {error && <p role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {notice && <p role="status" className="mt-5 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

        <form onSubmit={addSlot} className="mt-6 grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="text-sm font-semibold text-slate-700">
            Start (UAE time)
            <input
              type="datetime-local"
              required
              value={startValue}
              onChange={(event) => setStartValue(event.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal text-slate-900"
            />
          </label>
          <label className="text-sm font-semibold text-slate-700">
            End (UAE time)
            <input
              type="datetime-local"
              required
              value={endValue}
              onChange={(event) => setEndValue(event.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal text-slate-900"
            />
          </label>
          <button type="submit" disabled={saving} className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
            <CalendarPlus className="h-4 w-4" /> {saving ? 'Adding...' : 'Add slot'}
          </button>
        </form>

        <section className="mt-8">
          <h2 className="mb-3 text-xl font-bold text-slate-900">Slots and bookings</h2>
          <div className="space-y-3">
            {slots.map((slot) => {
              const booking = slot.booking;
              return (
                <article key={slot.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-slate-900">{formatBookingTime(slot.startAt)} – {formatBookingTime(slot.endAt)}</p>
                      <p className={`mt-1 text-sm font-medium ${slot.isBooked ? 'text-amber-700' : 'text-green-700'}`}>
                        {slot.isBooked ? 'Booked' : 'Available'}
                      </p>
                    </div>
                    {!slot.isBooked && (
                      <button
                        type="button"
                        onClick={() => void removeSlot(slot.id)}
                        className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="h-4 w-4" /> Remove
                      </button>
                    )}
                  </div>
                  {booking && (
                    <div className="mt-3 border-t border-slate-100 pt-3 text-sm text-slate-700">
                      <p><span className="font-semibold">Student:</span> {booking.studentUserId}</p>
                      <p className="mt-1 whitespace-pre-wrap"><span className="font-semibold">Question:</span> {booking.question}</p>
                    </div>
                  )}
                </article>
              );
            })}
            {slots.length === 0 && <p className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-600">No slots have been created.</p>}
          </div>
        </section>
      </div>
    </main>
  );
}
