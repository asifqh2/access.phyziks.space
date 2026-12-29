'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSession, useUser } from '@clerk/nextjs';
import { AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import {
  BookingSlot,
  StudentBooking,
  bookingRequest,
  isBookingApiConfigured,
} from '@/lib/booking-api';

// ── UAE helpers ───────────────────────────────────────────────────────────────

const UAE_TZ = 'Asia/Dubai';

function todayUAE(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: UAE_TZ }).format(new Date());
}

function weekStart(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00+04:00`);
  const day = d.getDay();
  d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day));
  return new Intl.DateTimeFormat('en-CA', { timeZone: UAE_TZ }).format(d);
}

function addDays(dateStr: string, n: number): string {
  const d = new Date(`${dateStr}T12:00:00+04:00`);
  d.setDate(d.getDate() + n);
  return new Intl.DateTimeFormat('en-CA', { timeZone: UAE_TZ }).format(d);
}

function formatDayHeader(dateStr: string) {
  return new Intl.DateTimeFormat('en-AE', {
    timeZone: UAE_TZ, weekday: 'short', day: 'numeric', month: 'short',
  }).format(new Date(`${dateStr}T12:00:00+04:00`));
}

function formatMonthYear(dateStr: string) {
  return new Intl.DateTimeFormat('en-AE', {
    timeZone: UAE_TZ, month: 'long', year: 'numeric',
  }).format(new Date(`${dateStr}T12:00:00+04:00`));
}

function formatHour(h: number) {
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour} ${h < 12 ? 'AM' : 'PM'}`;
}

function formatFullTime(startIso: string, endIso: string) {
  const fmt = (iso: string) =>
    new Intl.DateTimeFormat('en-AE', { timeZone: UAE_TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso));
  const day = new Intl.DateTimeFormat('en-AE', {
    timeZone: UAE_TZ, weekday: 'long', day: 'numeric', month: 'long',
  }).format(new Date(startIso));
  return `${day}, ${fmt(startIso)} – ${fmt(endIso)}`;
}

function isoToUAEDateHour(iso: string): { date: string; hour: number } {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: UAE_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    hour: parseInt(get('hour'), 10),
  };
}

const HOURS = Array.from({ length: 17 }, (_, i) => i + 6); // 6 AM – 10 PM

// ── Component ─────────────────────────────────────────────────────────────────

export default function BookingClient() {
  const { isLoaded: isUserLoaded, user } = useUser();
  const { isLoaded: isSessionLoaded, session } = useSession();
  const isConfigured = isBookingApiConfigured();
  const getToken = useCallback(() => session?.getToken() ?? Promise.resolve(null), [session]);

  const [slots, setSlots]               = useState<BookingSlot[]>([]);
  const [myBookings, setMyBookings]     = useState<StudentBooking[]>([]);
  const [weekOf, setWeekOf]             = useState(() => weekStart(todayUAE()));
  const [selectedSlot, setSelectedSlot] = useState<BookingSlot | null>(null);
  const [question, setQuestion]         = useState('');
  const [loading, setLoading]           = useState(true);
  const [submitting, setSubmitting]     = useState(false);
  const [error, setError]               = useState('');
  const [notice, setNotice]             = useState('');
  const ready = isUserLoaded && isSessionLoaded;

  const loadBookings = useCallback(async () => {
    if (!ready || !user) return;
    if (!isConfigured) { setError('Booking is not configured.'); return; }
    setError('');
    try {
      const result = await bookingRequest<{ slots: BookingSlot[]; bookings: StudentBooking[] }>(getToken, '/slots');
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
    if (!selectedSlot || !isConfigured) return;
    setError(''); setNotice(''); setSubmitting(true);
    try {
      await bookingRequest(getToken, '/book', {
        method: 'POST',
        body: JSON.stringify({ slotId: selectedSlot.id, question }),
      });
      setSelectedSlot(null);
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
    } finally { setSubmitting(false); }
  }

  if (!ready || loading) return <main className="mx-auto max-w-5xl px-4 py-16 text-center text-slate-600">Loading…</main>;
  if (!user)             return <main className="mx-auto max-w-5xl px-4 py-16 text-center text-slate-700">Sign in to book a session.</main>;
  if (!isConfigured) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-16">
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
          Booking is not configured. Please contact the site administrator.
        </p>
      </main>
    );
  }

  const weekDates = Array.from({ length: 7 }, (_, i) => addDays(weekOf, i));

  // Map: "YYYY-MM-DD|HH" -> slot
  const slotMap = new Map<string, BookingSlot>();
  for (const slot of slots) {
    const { date, hour } = isoToUAEDateHour(slot.startAt);
    slotMap.set(`${date}|${hour}`, slot);
  }

  const myBookingSlotIds = new Set(myBookings.map(b => b.slotId));

  return (
    <main className="min-h-[70vh] bg-slate-50 px-2 py-10 sm:px-4 sm:py-14">
      <div className="mx-auto max-w-5xl">

        {/* Header */}
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-1 text-sm font-semibold uppercase tracking-wide text-indigo-600">Student sessions</p>
            <h1 className="text-3xl font-bold text-slate-900">Book a slot</h1>
            <p className="mt-1 text-sm text-slate-500">
              Click an available slot to book it. Times in UAE (GST, UTC+4).
              <span className="ml-3 inline-flex items-center gap-1.5"><span className="inline-block rounded-md bg-indigo-500 px-1.5 py-0.5 text-[10px] font-semibold text-white">Book</span> Available</span>
              <span className="ml-3 inline-flex items-center gap-1.5"><span className="inline-block rounded-md bg-red-400 px-1.5 py-0.5 text-[10px] font-bold text-white">Booked</span> Taken</span>
              <span className="ml-3 inline-flex items-center gap-1.5"><span className="inline-block rounded-md bg-green-600 px-1.5 py-0.5 text-[10px] font-bold text-white">Yours</span> Your booking</span>
            </p>
          </div>
          <button type="button" onClick={() => void loadBookings()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">
            <RefreshCw className="h-4 w-4" /> Refresh
          </button>
        </div>

        {error  && <p role="alert"  className="mb-5 rounded-lg border border-red-200   bg-red-50   p-3 text-sm text-red-800"  >{error}</p>}
        {notice && <p role="status" className="mb-5 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

        {/* Week navigation */}
        <div className="mb-3 flex items-center gap-3">
          <button onClick={() => setWeekOf(w => addDays(w, -7))}
            className="rounded-lg border border-slate-300 bg-white p-2 hover:bg-slate-100">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="text-base font-semibold text-slate-800">{formatMonthYear(weekOf)}</span>
          <button onClick={() => setWeekOf(w => addDays(w, 7))}
            className="rounded-lg border border-slate-300 bg-white p-2 hover:bg-slate-100">
            <ChevronRight className="h-4 w-4" />
          </button>
          <button onClick={() => setWeekOf(weekStart(todayUAE()))}
            className="ml-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100">
            Today
          </button>
        </div>

        {/* Calendar grid */}
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full border-collapse text-xs">
            <thead>
              <tr>
                <th className="w-14 border-b border-r border-slate-200 bg-slate-50 py-2 text-center text-slate-400 font-normal">UAE</th>
                {weekDates.map(date => {
                  const isToday = date === todayUAE();
                  return (
                    <th key={date} className={`border-b border-r border-slate-200 py-2 px-1 text-center font-semibold ${isToday ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-50 text-slate-700'}`}>
                      {formatDayHeader(date)}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {HOURS.map(hour => (
                <tr key={hour}>
                  <td className="border-b border-r border-slate-100 bg-slate-50 py-2 text-center text-slate-400 font-normal">
                    {formatHour(hour)}
                  </td>
                  {weekDates.map(date => {
                    const slot = slotMap.get(`${date}|${hour}`);
                    const isMine = slot ? myBookingSlotIds.has(slot.id) : false;
                    const isBooked = slot?.isBooked ?? false;
                    const isSelected = selectedSlot?.id === slot?.id;

                    // No slot created by admin → blank, non-interactive
                    if (!slot) {
                      return (
                        <td key={date} className="border-b border-r border-slate-100 bg-white py-1 px-1" />
                      );
                    }

                    // Mine (I booked it)
                    if (isMine) {
                      const myBooking = myBookings.find(b => b.slotId === slot.id);
                      return (
                        <td key={date} className="border-b border-r border-slate-100 bg-green-100 py-2 px-1 text-center" title="Your booking">
                          <span className="inline-block rounded-md bg-green-600 px-1.5 py-0.5 text-[10px] font-bold text-white leading-tight">Yours</span>
                          {myBooking?.meetLink && (
                            <a href={myBooking.meetLink} target="_blank" rel="noopener noreferrer"
                              className="mt-0.5 block text-[9px] text-green-700 underline truncate max-w-[80px] mx-auto"
                              title="Join Google Meet">Meet</a>
                          )}
                        </td>
                      );
                    }

                    // Booked by someone else
                    if (isBooked) {
                      return (
                        <td key={date} className="border-b border-r border-slate-100 bg-red-50 py-2 px-1 text-center" title="Already booked">
                          <span className="inline-block rounded-md bg-red-400 px-1.5 py-0.5 text-[10px] font-bold text-white leading-tight">Booked</span>
                        </td>
                      );
                    }

                    // Selected by this student right now
                    if (isSelected) {
                      return (
                        <td key={date}
                          className="border-b border-r border-indigo-300 bg-indigo-200 py-2 px-1 text-center cursor-pointer ring-2 ring-inset ring-indigo-500"
                          onClick={() => { setSelectedSlot(null); setError(''); }}
                          title="Click to deselect">
                          <span className="inline-block rounded-md bg-indigo-700 px-1.5 py-0.5 text-[10px] font-bold text-white leading-tight">✓ Pick</span>
                        </td>
                      );
                    }

                    // Available — admin created, not yet booked
                    return (
                      <td key={date}
                        className="border-b border-r border-slate-100 bg-indigo-50 py-2 px-1 text-center cursor-pointer hover:bg-indigo-100 transition-colors"
                        onClick={() => { setSelectedSlot(slot); setError(''); }}
                        title="Click to book this slot">
                        <span className="inline-block rounded-md bg-indigo-500 px-1.5 py-0.5 text-[10px] font-semibold text-white leading-tight hover:bg-indigo-600">Book</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Booking form */}
        {selectedSlot && (
          <form onSubmit={submitBooking}
            className="mt-6 rounded-xl border border-indigo-200 bg-white p-5 shadow-sm">
            <p className="mb-3 text-sm font-semibold text-indigo-700">
              Selected: {formatFullTime(selectedSlot.startAt, selectedSlot.endAt)}
            </p>
            <label htmlFor="booking-question" className="mb-2 block font-semibold text-slate-900">
              What would you like help with?
            </label>
            <textarea
              id="booking-question"
              value={question}
              onChange={e => setQuestion(e.target.value)}
              minLength={3} maxLength={1200} required rows={4}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
              placeholder="Describe your question or topic (3–1200 characters)."
            />
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="submit" disabled={submitting || question.trim().length < 3}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
                {submitting ? 'Booking…' : <><CheckCircle2 className="h-4 w-4" /> Confirm booking</>}
              </button>
              <button type="button" onClick={() => setSelectedSlot(null)}
                className="text-sm text-slate-500 hover:text-slate-700">Cancel</button>
            </div>
          </form>
        )}

        {/* My bookings */}
        {myBookings.length > 0 && (
          <section className="mt-8">
            <h2 className="mb-2 text-base font-bold text-slate-900">Your bookings</h2>
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-xs font-semibold text-slate-500 uppercase">
                  <tr>
                    <th className="px-3 py-2 text-left">Time (UAE)</th>
                    <th className="px-3 py-2 text-left">Your question</th>
                    <th className="px-3 py-2 text-center">Meet link</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {myBookings.map(b => {
                    const slot = slots.find(s => s.id === b.slotId);
                    return (
                      <tr key={b.slotId} className="hover:bg-green-50">
                        <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-800">
                          {slot ? formatFullTime(slot.startAt, slot.endAt) : '—'}
                        </td>
                        <td className="px-3 py-2 text-slate-600 max-w-xs truncate">{b.question}</td>
                        <td className="px-3 py-2 text-center">
                          {b.meetLink ? (
                            <a href={b.meetLink} target="_blank" rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg bg-green-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-green-700">
                              🎥 Join Meet
                            </a>
                          ) : (
                            <span className="text-xs text-slate-400 italic">Generating…</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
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
