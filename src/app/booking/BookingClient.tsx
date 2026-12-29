'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSession, useUser } from '@clerk/nextjs';
import { AlertCircle, CalendarClock, CheckCircle2, RefreshCw } from 'lucide-react';
import {
  BookingSlot,
  StudentBooking,
  bookingRequest,
  isBookingApiConfigured,
} from '@/lib/booking-api';

// ── UAE timezone helpers ──────────────────────────────────────────────────────

const UAE_TZ = 'Asia/Dubai';

function toUAEParts(iso: string) {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: UAE_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: parseInt(get('hour'), 10) };
}

function formatDate(dateStr: string) {
  // dateStr = 'YYYY-MM-DD'
  return new Intl.DateTimeFormat('en-AE', {
    timeZone: UAE_TZ,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${dateStr}T12:00:00+04:00`));
}

function formatHour(hour: number) {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  const ampm = hour < 12 ? 'AM' : 'PM';
  return `${h}:00 ${ampm}`;
}

function formatHourRange(startIso: string, endIso: string) {
  const fmt = (iso: string) =>
    new Intl.DateTimeFormat('en-AE', {
      timeZone: UAE_TZ,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(iso));
  return `${fmt(startIso)} – ${fmt(endIso)}`;
}

// ── Types ─────────────────────────────────────────────────────────────────────

type DayGroup = {
  date: string; // 'YYYY-MM-DD' in UAE
  label: string;
  slots: BookingSlot[];
};

function groupByDay(slots: BookingSlot[]): DayGroup[] {
  const map = new Map<string, BookingSlot[]>();
  for (const slot of slots) {
    const { date } = toUAEParts(slot.startAt);
    if (!map.has(date)) map.set(date, []);
    map.get(date)!.push(slot);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, daySlots]) => ({
      date,
      label: formatDate(date),
      slots: daySlots.sort((a, b) =>
        toUAEParts(a.startAt).hour - toUAEParts(b.startAt).hour,
      ),
    }));
}

// ── Component ─────────────────────────────────────────────────────────────────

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
    if (!user) { setLoading(false); return; }
    let active = true;
    void loadBookings().finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadBookings, ready, user]);

  async function submitBooking(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedSlotId || !isConfigured) return;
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
        setError('That slot was just taken. Please choose another.');
      } else {
        setError(message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (!ready || loading) {
    return <main className="mx-auto max-w-4xl px-4 py-16 text-center text-slate-600">Loading available slots…</main>;
  }
  if (!user) {
    return <main className="mx-auto max-w-4xl px-4 py-16 text-center text-slate-700">Sign in to book a session.</main>;
  }
  if (!isConfigured) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-16">
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
          Booking is not configured. Please contact the site administrator.
        </p>
      </main>
    );
  }

  const days = groupByDay(slots);
  const myBookingIds = new Set(myBookings.map((b) => b.slotId));
  const selectedSlot = slots.find((s) => s.id === selectedSlotId);

  return (
    <main className="min-h-[70vh] bg-slate-50 px-4 py-10 sm:py-14">
      <div className="mx-auto max-w-4xl">

        {/* Header */}
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-2 text-sm font-semibold uppercase tracking-wide text-indigo-600">Student sessions</p>
            <h1 className="text-3xl font-bold text-slate-900">Book a slot</h1>
            <p className="mt-2 text-slate-600">Pick an hour and include the question you want help with.</p>
          </div>
          <button
            type="button"
            onClick={() => void loadBookings()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
          >
            <RefreshCw className="h-4 w-4" /> Refresh
          </button>
        </div>

        {error && <p role="alert" className="mb-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {notice && <p role="status" className="mb-5 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

        {/* Day groups */}
        {days.length === 0 && !error && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-slate-600">
            No upcoming slots are available yet. Check back later.
          </div>
        )}

        <div className="space-y-8">
          {days.map((day) => (
            <section key={day.date}>
              <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-slate-700">
                <CalendarClock className="h-4 w-4 text-indigo-500" />
                {day.label}
              </h2>

              {/* Hourly grid */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                {day.slots.map((slot) => {
                  const isBooked = slot.isBooked;
                  const isMine = myBookingIds.has(slot.id);
                  const isSelected = selectedSlotId === slot.id;
                  const { hour } = toUAEParts(slot.startAt);

                  let cardClass = 'relative rounded-xl border p-3 text-center transition-all ';
                  let labelClass = 'text-sm font-semibold ';
                  let subClass = 'mt-0.5 text-xs ';

                  if (isMine) {
                    cardClass += 'border-green-300 bg-green-50 cursor-default';
                    labelClass += 'text-green-800';
                    subClass += 'text-green-600';
                  } else if (isBooked) {
                    cardClass += 'border-slate-200 bg-slate-100 cursor-not-allowed opacity-70';
                    labelClass += 'text-slate-500';
                    subClass += 'text-slate-400';
                  } else if (isSelected) {
                    cardClass += 'border-indigo-500 bg-indigo-50 ring-2 ring-indigo-200 cursor-pointer';
                    labelClass += 'text-indigo-900';
                    subClass += 'text-indigo-600';
                  } else {
                    cardClass += 'border-slate-200 bg-white hover:border-indigo-400 hover:bg-indigo-50 cursor-pointer';
                    labelClass += 'text-slate-900';
                    subClass += 'text-slate-500';
                  }

                  return (
                    <button
                      key={slot.id}
                      type="button"
                      disabled={isBooked && !isMine}
                      onClick={() => {
                        if (isBooked) return;
                        setSelectedSlotId(isSelected ? null : slot.id);
                        setError('');
                      }}
                      className={cardClass}
                      aria-pressed={isSelected}
                      aria-label={`${formatHour(hour)}${isBooked ? ' – booked' : ''}`}
                    >
                      <p className={labelClass}>{formatHour(hour)}</p>
                      <p className={subClass}>
                        {isMine ? 'Your booking' : isBooked ? 'Booked' : formatHourRange(slot.startAt, slot.endAt)}
                      </p>
                      {isSelected && (
                        <span className="absolute -top-1.5 -right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-indigo-600 text-[9px] text-white font-bold">✓</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>

        {/* Booking form — appears when a slot is selected */}
        {selectedSlot && (
          <form
            onSubmit={submitBooking}
            className="mt-8 rounded-xl border border-indigo-100 bg-white p-5 shadow-sm"
          >
            <p className="mb-3 text-sm font-semibold text-indigo-700">
              Selected: {formatHourRange(selectedSlot.startAt, selectedSlot.endAt)} · {formatDate(toUAEParts(selectedSlot.startAt).date)}
            </p>
            <label htmlFor="booking-question" className="mb-2 block font-semibold text-slate-900">
              What would you like help with?
            </label>
            <textarea
              id="booking-question"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              minLength={3}
              maxLength={1200}
              required
              rows={4}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
              placeholder="Describe your question or topic for this session (3–1200 characters)."
            />
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={submitting || question.trim().length < 3}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? 'Booking…' : <><CheckCircle2 className="h-4 w-4" /> Confirm booking</>}
              </button>
              <button
                type="button"
                onClick={() => setSelectedSlotId(null)}
                className="text-sm text-slate-500 hover:text-slate-700"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* My bookings summary */}
        {myBookings.length > 0 && (
          <section className="mt-10">
            <h2 className="mb-3 text-lg font-bold text-slate-900">Your bookings</h2>
            <div className="space-y-2">
              {myBookings.map((b) => {
                const slot = slots.find((s) => s.id === b.slotId);
                return (
                  <div key={b.slotId} className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-slate-700">
                    {slot && (
                      <p className="font-semibold text-green-800">
                        {formatHourRange(slot.startAt, slot.endAt)} · {formatDate(toUAEParts(slot.startAt).date)}
                      </p>
                    )}
                    <p className="mt-1 text-slate-600">Your question: {b.question}</p>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <p className="mt-8 flex items-start gap-2 text-xs text-slate-500">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          Times are shown in UAE Time (GST, UTC+4). A slot is claimed atomically, so only one student can book it.
        </p>
      </div>
    </main>
  );
}
