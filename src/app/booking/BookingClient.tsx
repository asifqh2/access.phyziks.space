'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSession, useUser } from '@clerk/nextjs';
import { AlertCircle, CalendarClock, CheckCircle2, RefreshCw } from 'lucide-react';
import {
  BookingSlot,
  StudentBooking,
  bookingRequest,
  formatBookingTime,
  isBookingApiConfigured,
} from '@/lib/booking-api';

export default function BookingClient() {
  const { isLoaded: isUserLoaded, user } = useUser();
  const { isLoaded: isSessionLoaded, session } = useSession();
  const isConfigured = isBookingApiConfigured();
  const getToken = useCallback(
    () => session?.getToken() ?? Promise.resolve(null),
    [session],
  );
  const [slots, setSlots] = useState<BookingSlot[]>([]);
  const [myBookings, setMyBookings] = useState<StudentBooking[]>([]);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const ready = isUserLoaded && isSessionLoaded;

  const loadBookings = useCallback(async () => {
    if (!ready || !user) return;
    if (!isConfigured) {
      setError('Booking is not configured. Please contact the site administrator.');
      return;
    }
    setError('');
    try {
      const result = await bookingRequest<{
        slots: BookingSlot[];
        bookings: StudentBooking[];
      }>(getToken, '/slots');
      setSlots(result.slots);
      setMyBookings(result.bookings);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load bookings.');
    }
  }, [getToken, isConfigured, ready, user]);

  useEffect(() => {
    if (!ready) return;
    if (!user) {
      setLoading(false);
      return;
    }

    let active = true;
    void loadBookings().finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [loadBookings, ready, user]);

  async function submitBooking(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedSlotId) return;
    if (!isConfigured) {
      setError('Booking is not configured. Please contact the site administrator.');
      return;
    }
    setError('');
    setNotice('');
    setSubmitting(true);

    try {
      await bookingRequest(getToken, '/book', {
        method: 'POST',
        body: JSON.stringify({ slotId: selectedSlotId, question }),
      });

      setSelectedSlotId(null);
      setQuestion('');
      setNotice('Your booking is confirmed.');
      await loadBookings();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'Could not confirm the booking.';
      if (message.includes('already booked') || message.includes('has passed')) {
        await loadBookings();
        setError('That slot was just booked or is no longer available. Choose another slot.');
      } else {
        setError(message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (!ready || loading) {
    return <main className="mx-auto max-w-5xl px-4 py-16 text-center text-slate-600">Loading available slots...</main>;
  }

  if (!user) {
    return <main className="mx-auto max-w-5xl px-4 py-16 text-center text-slate-700">Sign in to book a session.</main>;
  }

  if (!isConfigured) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-16">
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
          Booking is not configured. Please contact the site administrator.
        </p>
      </main>
    );
  }

  return (
    <main className="min-h-[70vh] bg-slate-50 px-4 py-10 sm:py-14">
      <div className="mx-auto max-w-5xl">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-2 text-sm font-semibold uppercase tracking-wide text-indigo-600">Student sessions</p>
            <h1 className="text-3xl font-bold text-slate-900">Book a slot</h1>
            <p className="mt-2 text-slate-600">Choose an open time and include the question you want help with.</p>
          </div>
          <button
            type="button"
            onClick={() => void loadBookings()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
          >
            <RefreshCw className="h-4 w-4" /> Refresh
          </button>
        </div>

        {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {notice && <p role="status" className="mb-4 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

        <section aria-label="Available appointment slots" className="grid gap-3 sm:grid-cols-2">
          {slots.map((slot) => {
            const booking = myBookings.find((item) => item.slotId === slot.id);
            const isSelected = selectedSlotId === slot.id;
            const unavailable = slot.isBooked;

            return (
              <article
                key={slot.id}
                className={`rounded-xl border bg-white p-4 shadow-sm ${unavailable ? 'border-slate-200 opacity-75' : isSelected ? 'border-indigo-500 ring-2 ring-indigo-100' : 'border-slate-200'}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex gap-3">
                    <CalendarClock className="mt-1 h-5 w-5 shrink-0 text-indigo-600" />
                    <div>
                      <p className="font-semibold text-slate-900">{formatBookingTime(slot.startAt)}</p>
                      <p className="text-sm text-slate-500">Ends {formatBookingTime(slot.endAt)}</p>
                    </div>
                  </div>
                  {unavailable && (
                    <span className="shrink-0 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
                      {booking ? 'Your booking' : 'Booked'}
                    </span>
                  )}
                  {!unavailable && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSlotId(isSelected ? null : slot.id);
                        setError('');
                      }}
                      className="shrink-0 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
                    >
                      {isSelected ? 'Selected' : 'Choose'}
                    </button>
                  )}
                </div>
                {booking && <p className="mt-3 border-t border-slate-100 pt-3 text-sm text-slate-600">Your question: {booking.question}</p>}
              </article>
            );
          })}
        </section>

        {slots.length === 0 && !error && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-slate-600">
            No upcoming slots are available yet. Check back later.
          </div>
        )}

        {selectedSlotId && (
          <form onSubmit={submitBooking} className="mt-6 rounded-xl border border-indigo-100 bg-white p-5 shadow-sm">
            <label htmlFor="booking-question" className="mb-2 block font-semibold text-slate-900">What would you like help with?</label>
            <textarea
              id="booking-question"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              minLength={3}
              maxLength={1200}
              required
              rows={4}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
              placeholder="Add your question or topic for this session (3–1200 characters)."
            />
            <button
              type="submit"
              disabled={submitting || question.trim().length < 3}
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? 'Booking...' : <><CheckCircle2 className="h-4 w-4" /> Confirm booking</>}
            </button>
          </form>
        )}

        <p className="mt-6 flex items-start gap-2 text-xs text-slate-500">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          Times are shown in UAE Time (GST, UTC+4). A slot is claimed atomically, so only one student can book it.
        </p>
      </div>
    </main>
  );
}
