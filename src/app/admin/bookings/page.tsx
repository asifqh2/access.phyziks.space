'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useSession, useUser } from '@clerk/nextjs';
import { CalendarPlus, CalendarRange, Trash2 } from 'lucide-react';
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

function uaeHourToUtcRange(date: string, hour: number): { startAt: string; endAt: string } {
  const pad = (n: number) => String(n).padStart(2, '0');
  const startAt = new Date(`${date}T${pad(hour)}:00:00+04:00`).toISOString();
  const endAt   = new Date(`${date}T${pad(hour + 1)}:00:00+04:00`).toISOString();
  return { startAt, endAt };
}

function formatHour(h: number) {
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:00 ${h < 12 ? 'AM' : 'PM'}`;
}

function todayUAE() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: UAE_TZ }).format(new Date());
}

/** Returns 'YYYY-MM-DD' strings for the next `days` days starting tomorrow, in UAE tz */
function nextDaysUAE(days: number): string[] {
  const result: string[] = [];
  const today = new Date();
  for (let i = 1; i <= days; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    result.push(new Intl.DateTimeFormat('en-CA', { timeZone: UAE_TZ }).format(d));
  }
  return result;
}

/** 0 = Sun … 6 = Sat */
function dayOfWeekUAE(dateStr: string): number {
  return new Date(`${dateStr}T12:00:00+04:00`).getDay();
}

function formatDateLabel(dateStr: string) {
  return new Intl.DateTimeFormat('en-AE', {
    timeZone: UAE_TZ,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${dateStr}T12:00:00+04:00`));
}

// Hours grid: 6 AM – 10 PM
const HOURS = Array.from({ length: 17 }, (_, i) => i + 6);

const DAYS_OF_WEEK = [
  { label: 'Sun', value: 0 },
  { label: 'Mon', value: 1 },
  { label: 'Tue', value: 2 },
  { label: 'Wed', value: 3 },
  { label: 'Thu', value: 4 },
  { label: 'Fri', value: 5 },
  { label: 'Sat', value: 6 },
];

// ── Component ─────────────────────────────────────────────────────────────────

export default function AdminBookingsPage() {
  const { isLoaded: isUserLoaded, user } = useUser();
  const { isLoaded: isSessionLoaded, session } = useSession();
  const isConfigured = isBookingApiConfigured();
  const getToken = useCallback(
    () => session?.getToken() ?? Promise.resolve(null),
    [session],
  );

  const [isAdmin, setIsAdmin]           = useState<boolean | null>(null);
  const [slots, setSlots]               = useState<AdminBookingSlot[]>([]);
  const [loading, setLoading]           = useState(true);
  const [error, setError]               = useState('');
  const [notice, setNotice]             = useState('');

  // Per-day form
  const [dateValue, setDateValue]       = useState('');
  const [selectedHours, setSelectedHours] = useState<Set<number>>(new Set());
  const [saving, setSaving]             = useState(false);

  // Bulk 3-week form
  const [bulkDays, setBulkDays]         = useState<Set<number>>(new Set());
  const [bulkHours, setBulkHours]       = useState<Set<number>>(new Set());
  const [bulkSaving, setBulkSaving]     = useState(false);
  const [bulkProgress, setBulkProgress] = useState('');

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

  // ── Per-day handlers ──────────────────────────────────────────────────────

  function toggleHour(h: number) {
    setSelectedHours((prev) => {
      const next = new Set(prev);
      next.has(h) ? next.delete(h) : next.add(h);
      return next;
    });
  }

  async function addSlots(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isConfigured || !dateValue || selectedHours.size === 0) return;
    setError(''); setNotice('');
    setSaving(true);
    const now = new Date();
    const errors: string[] = [];
    const count = selectedHours.size;

    for (const hour of Array.from(selectedHours).sort((a, b) => a - b)) {
      const { startAt, endAt } = uaeHourToUtcRange(dateValue, hour);
      if (new Date(startAt) <= now) { errors.push(`${formatHour(hour)} is in the past — skipped.`); continue; }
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
    setNotice(errors.length > 0 ? errors.join(' | ') : `${count} slot(s) added.`);
    await loadData();
    setSaving(false);
  }

  // ── Bulk 3-week handler ───────────────────────────────────────────────────

  async function addBulkSlots() {
    if (!isConfigured || bulkDays.size === 0 || bulkHours.size === 0) return;
    setError(''); setNotice(''); setBulkProgress('');
    setBulkSaving(true);

    const futureDates = nextDaysUAE(21);
    const now = new Date();

    // Build list of (date, hour) pairs that match selected weekdays and don't already exist
    const existingKeys = new Set(
      slots.map((s) => new Date(s.startAt).toISOString()),
    );

    const toCreate: Array<{ date: string; hour: number }> = [];
    for (const date of futureDates) {
      if (!bulkDays.has(dayOfWeekUAE(date))) continue;
      for (const hour of Array.from(bulkHours).sort((a, b) => a - b)) {
        const { startAt, endAt } = uaeHourToUtcRange(date, hour);
        if (new Date(startAt) <= now) continue;
        if (existingKeys.has(new Date(startAt).toISOString())) continue;
        toCreate.push({ date, hour });
        // Optimistically mark as existing so we don't double-create on retry
        existingKeys.add(new Date(startAt).toISOString());
        void endAt; // used below
      }
    }

    if (toCreate.length === 0) {
      setNotice('All selected slots already exist for the next 3 weeks.');
      setBulkSaving(false);
      return;
    }

    let done = 0;
    let failed = 0;
    for (const { date, hour } of toCreate) {
      const { startAt, endAt } = uaeHourToUtcRange(date, hour);
      setBulkProgress(`Creating ${done + 1} / ${toCreate.length}…`);
      try {
        await bookingRequest(getToken, '/slots', {
          method: 'POST',
          body: JSON.stringify({ startAt, endAt }),
        });
        done++;
      } catch {
        failed++;
      }
    }

    setBulkProgress('');
    setNotice(
      failed > 0
        ? `${done} slot(s) created, ${failed} failed (overlaps or errors).`
        : `${done} slot(s) created across the next 3 weeks.`,
    );
    await loadData();
    setBulkSaving(false);
  }

  // ── Remove ────────────────────────────────────────────────────────────────

  async function removeSlot(slotId: string) {
    if (!isConfigured) return;
    setError(''); setNotice('');
    try {
      await bookingRequest(getToken, `/slots/${encodeURIComponent(slotId)}`, { method: 'DELETE' });
      setNotice('Slot removed.');
      await loadData();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not remove the slot.');
    }
  }

  // ── Render guards ─────────────────────────────────────────────────────────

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

  // Preview: which dates + hours will bulk-create
  const futureDates = nextDaysUAE(21);
  const bulkPreview = futureDates.filter((d) => bulkDays.has(dayOfWeekUAE(d)));

  return (
    <main className="min-h-[70vh] bg-slate-50 px-4 py-10 sm:py-14">
      <div className="mx-auto max-w-5xl">
        <p className="mb-2 text-sm font-semibold uppercase tracking-wide text-indigo-600">Admin</p>
        <h1 className="text-3xl font-bold text-slate-900">Booking management</h1>
        <p className="mt-2 text-slate-600">Manage available slots. All times in UAE (GST, UTC+4).</p>

        {error  && <p role="alert"   className="mt-5 rounded-lg border border-red-200   bg-red-50   p-3 text-sm text-red-800"  >{error}</p>}
        {notice && <p role="status"  className="mt-5 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

        {/* ── Bulk 3-week section ── */}
        <section className="mt-6 rounded-xl border border-indigo-200 bg-indigo-50 p-5 shadow-sm">
          <div className="mb-4 flex items-center gap-2">
            <CalendarRange className="h-5 w-5 text-indigo-600" />
            <h2 className="text-lg font-bold text-indigo-900">Bulk — next 3 weeks</h2>
          </div>
          <p className="mb-4 text-sm text-indigo-700">
            Pick which days of the week and which hours. All matching slots for the next 21 days will be created at once. Already-existing slots are skipped.
          </p>

          {/* Day-of-week picker */}
          <p className="mb-2 text-sm font-semibold text-slate-700">Days of the week</p>
          <div className="mb-4 flex flex-wrap gap-2">
            {DAYS_OF_WEEK.map(({ label, value }) => {
              const on = bulkDays.has(value);
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => setBulkDays((prev) => { const n = new Set(prev); on ? n.delete(value) : n.add(value); return n; })}
                  className={`rounded-lg border px-4 py-2 text-sm font-semibold transition-all
                    ${on ? 'border-indigo-500 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-indigo-400 hover:bg-indigo-50'}`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {/* Hour picker */}
          <p className="mb-2 text-sm font-semibold text-slate-700">Hours to open each selected day</p>
          <div className="mb-4 grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-9">
            {HOURS.map((h) => {
              const on = bulkHours.has(h);
              return (
                <button
                  key={h}
                  type="button"
                  onClick={() => setBulkHours((prev) => { const n = new Set(prev); on ? n.delete(h) : n.add(h); return n; })}
                  className={`rounded-lg border px-2 py-2 text-xs font-semibold transition-all
                    ${on ? 'border-indigo-500 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-indigo-400 hover:bg-indigo-50'}`}
                >
                  {formatHour(h)}
                </button>
              );
            })}
          </div>

          {/* Preview */}
          {bulkPreview.length > 0 && bulkHours.size > 0 && (
            <div className="mb-4 rounded-lg border border-indigo-200 bg-white p-3 text-xs text-slate-600">
              <span className="font-semibold text-slate-800">Preview — </span>
              {bulkPreview.length} day(s) × {bulkHours.size} hour(s) ={' '}
              <span className="font-semibold text-indigo-700">
                up to {bulkPreview.length * bulkHours.size} slots
              </span>
              {' '}({bulkPreview.map(formatDateLabel).join(', ')})
            </div>
          )}

          {bulkProgress && (
            <p className="mb-3 text-sm font-medium text-indigo-700">{bulkProgress}</p>
          )}

          <button
            type="button"
            disabled={bulkSaving || bulkDays.size === 0 || bulkHours.size === 0}
            onClick={() => void addBulkSlots()}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <CalendarRange className="h-4 w-4" />
            {bulkSaving ? bulkProgress || 'Creating slots…' : 'Create slots for next 3 weeks'}
          </button>
        </section>

        {/* ── Per-day section ── */}
        <form onSubmit={addSlots} className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center gap-2">
            <CalendarPlus className="h-5 w-5 text-slate-600" />
            <h2 className="text-lg font-bold text-slate-900">Add slots for a specific date</h2>
          </div>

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
                  const alreadyExists = slots.some(
                    (s) => new Date(s.startAt).toISOString() === new Date(startAt).toISOString(),
                  );
                  const selected = selectedHours.has(h);
                  return (
                    <button
                      key={h}
                      type="button"
                      disabled={alreadyExists}
                      onClick={() => toggleHour(h)}
                      className={`rounded-lg border px-2 py-2 text-xs font-semibold transition-all
                        ${alreadyExists
                          ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                          : selected
                          ? 'border-indigo-500 bg-indigo-600 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:border-indigo-400 hover:bg-indigo-50'}`}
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

        {/* ── Existing slots ── */}
        <section className="mt-10">
          <h2 className="mb-3 text-xl font-bold text-slate-900">
            All slots
            <span className="ml-2 text-base font-normal text-slate-500">
              ({slots.filter((s) => s.isBooked).length} booked, {slots.filter((s) => !s.isBooked).length} available)
            </span>
          </h2>
          <div className="space-y-3">
            {[...slots]
              .sort((a, b) => {
                if (a.isBooked && !b.isBooked) return -1;
                if (!a.isBooked && b.isBooked) return 1;
                return new Date(a.startAt).getTime() - new Date(b.startAt).getTime();
              })
              .map((slot) => {
                const booking = slot.booking;
                return (
                  <article
                    key={slot.id}
                    className={`rounded-xl border p-4 shadow-sm ${slot.isBooked ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {formatUAE(slot.startAt)} –{' '}
                          {new Intl.DateTimeFormat('en-AE', {
                            timeZone: UAE_TZ,
                            hour: 'numeric',
                            minute: '2-digit',
                            hour12: true,
                          }).format(new Date(slot.endAt))}
                        </p>
                        <p className={`mt-1 text-sm font-medium ${slot.isBooked ? 'text-amber-700' : 'text-green-700'}`}>
                          {slot.isBooked ? '● Booked' : '● Available'}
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
                      <div className="mt-3 rounded-lg border border-amber-200 bg-white p-3 text-sm text-slate-700">
                        <p className="font-semibold text-slate-800">Student question:</p>
                        <p className="mt-1 whitespace-pre-wrap text-slate-700">{booking.question}</p>
                        <p className="mt-2 text-xs text-slate-400">Student ID: {booking.studentUserId}</p>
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
