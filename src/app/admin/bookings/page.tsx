'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useSession, useUser } from '@clerk/nextjs';
import { CalendarPlus, Trash2 } from 'lucide-react';
import {
  AdminBookingSlot,
  bookingRequest,
  isBookingApiConfigured,
} from '@/lib/booking-api';

// ── UAE helpers ───────────────────────────────────────────────────────────────

const UAE_TZ = 'Asia/Dubai';

function formatUAE(iso: string) {
  return new Intl.DateTimeFormat('en-AE', {
    timeZone: UAE_TZ,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}

/** Convert a 'YYYY-MM-DD' date + hour (0-23) in UAE to UTC ISO strings for start/end */
function uaeHourToUtcRange(date: string, hour: number): { startAt: string; endAt: string } {
  // Build an ISO string with explicit UAE offset (+04:00)
  const pad = (n: number) => String(n).padStart(2, '0');
  const startAt = new Date(`${date}T${pad(hour)}:00:00+04:00`).toISOString();
  const endAt = new Date(`${date}T${pad(hour + 1)}:00:00+04:00`).toISOString();
  return { startAt, endAt };
}

function formatHour(h: number) {
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:00 ${h < 12 ? 'AM' : 'PM'}`;
}

/** Today's date in UAE as 'YYYY-MM-DD' */
function todayUAE() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: UAE_TZ }).format(new Date());
}

// Hours shown in the grid (6 AM – 10 PM)
const HOURS = Array.from({ length: 17 }, (_, i) => i + 6);

// ── Component ─────────────────────────────────────────────────────────────────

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
  const [dateValue, setDateValue] = useState('');
  const [selectedHours, setSelectedHours] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const ready = isUserLoaded && isSessionLoaded;

  const loadData = useCallback(async () => {
    if (!user) return;
    setError('');
    try {
      const result = await bookingRequest<{ slots: AdminBookingSlot[] }>(getToken, '/admin');
      setIsAdmin(true);
      setSlots(result.slots);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load booking data.');
      setIsAdmin(false);
    }
  }, [getToken, user]);

  useEffect(() => {
    if (!ready) return;
    if (!user) { setLoading(false); setIsAdmin(false); return; }
    if (!isConfigured) {
      setError('Booking is not configured.');
      setIsAdmin(false);
      setLoading(false);
      return;
    }
    let active = true;
    void loadData().finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isConfigured, loadData, ready, user]);

  function toggleHour(h: number) {
    setSelectedHours((prev) => {
      const next = new Set(prev);
      if (next.has(h)) next.delete(h); else next.add(h);
      return next;
    });
  }

  async function addSlots(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isConfigured || !dateValue || selectedHours.size === 0) return;
    setError('');
    setNotice('');
    setSaving(true);

    const now = new Date();
    const errors: string[] = [];

    for (const hour of Array.from(selectedHours).sort((a, b) => a - b)) {
      const { startAt, endAt } = uaeHourToUtcRange(dateValue, hour);
      if (new Date(startAt) <= now) {
        errors.push(`${formatHour(hour)} is in the past — skipped.`);
        continue;
      }
      try {
        await bookingRequest(getToken, '/slots', {
          method: 'POST',
          body: JSON.stringify({ startAt, endAt }),
        });
      } catch (caught) {
        errors.push(`${formatHour(hour)}: ${caught instanceof Error ? caught.message : 'failed'}`);
      }
    }

    setSelectedHours(new Set());
    setNotice(errors.length > 0 ? errors.join(' | ') : `${selectedHours.size} slot(s) added.`);
    await loadData();
    setSaving(false);
  }

  async function removeSlot(slotId: string) {
    if (!isConfigured) return;
    setError('');
    setNotice('');
    try {
      await bookingRequest(getToken, `/slots/${encodeURIComponent(slotId)}`, { method: 'DELETE' });
      setNotice('Slot removed.');
      await loadData();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not remove the slot.');
    }
  }

  if (!ready || loading) {
    return <main className="mx-auto max-w-5xl px-4 py-16 text-center text-slate-600">Loading booking management…</main>;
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
        <p className="mt-2 text-slate-600">Select a date and pick hours to open. Times are UAE (GST, UTC+4).</p>

        {error && <p role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {notice && <p role="status" className="mt-5 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

        {/* Add slots form */}
        <form onSubmit={addSlots} className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4">
            <label className="text-sm font-semibold text-slate-700">
              Date (UAE)
              <input
                type="date"
                required
                min={todayUAE()}
                value={dateValue}
                onChange={(e) => { setDateValue(e.target.value); setSelectedHours(new Set()); }}
                className="mt-1 block w-48 rounded-lg border border-slate-300 px-3 py-2 font-normal text-slate-900"
              />
            </label>
          </div>

          {dateValue && (
            <>
              <p className="mb-2 text-sm font-semibold text-slate-700">Select hours to open</p>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-9">
                {HOURS.map((h) => {
                  const { startAt } = uaeHourToUtcRange(dateValue, h);
                  const alreadyExists = slots.some((s) => s.startAt === startAt || new Date(s.startAt).toISOString() === new Date(startAt).toISOString());
                  const selected = selectedHours.has(h);
                  return (
                    <button
                      key={h}
                      type="button"
                      disabled={alreadyExists}
                      onClick={() => toggleHour(h)}
                      className={`rounded-lg border px-2 py-2 text-xs font-semibold transition-all
                        ${alreadyExists ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed' :
                          selected ? 'border-indigo-500 bg-indigo-600 text-white' :
                          'border-slate-300 bg-white text-slate-700 hover:border-indigo-400 hover:bg-indigo-50'}`}
                    >
                      {formatHour(h)}
                      {alreadyExists && <span className="ml-1 text-[9px]">✓</span>}
                    </button>
                  );
                })}
              </div>
              <button
                type="submit"
                disabled={saving || selectedHours.size === 0}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <CalendarPlus className="h-4 w-4" />
                {saving ? 'Adding…' : `Add ${selectedHours.size || ''} slot${selectedHours.size !== 1 ? 's' : ''}`}
              </button>
            </>
          )}
        </form>

        {/* Existing slots */}
        <section className="mt-10">
          <h2 className="mb-3 text-xl font-bold text-slate-900">All slots</h2>
          <div className="space-y-3">
            {slots.map((slot) => {
              const booking = slot.booking;
              return (
                <article key={slot.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {formatUAE(slot.startAt)} – {new Intl.DateTimeFormat('en-AE', { timeZone: UAE_TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(slot.endAt))}
                      </p>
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
                      <p><span className="font-semibold">Student ID:</span> {booking.studentUserId}</p>
                      <p className="mt-1 whitespace-pre-wrap"><span className="font-semibold">Question:</span> {booking.question}</p>
                    </div>
                  )}
                </article>
              );
            })}
            {slots.length === 0 && (
              <p className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-600">
                No slots created yet.
              </p>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
