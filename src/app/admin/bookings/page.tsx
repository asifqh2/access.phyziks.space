'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useSession, useUser } from '@clerk/nextjs';
import { CalendarRange, ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import {
  AdminBookingSlot,
  bookingRequest,
  isBookingApiConfigured,
} from '@/lib/booking-api';

// ── UAE helpers ───────────────────────────────────────────────────────────────

const UAE_TZ = 'Asia/Dubai';

function uaeHourToUtcRange(date: string, hour: number) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    startAt: new Date(`${date}T${pad(hour)}:00:00+04:00`).toISOString(),
    endAt:   new Date(`${date}T${pad(hour + 1)}:00:00+04:00`).toISOString(),
  };
}

function todayUAE(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: UAE_TZ }).format(new Date());
}

/** Returns the Monday of the week that contains `dateStr` (YYYY-MM-DD) */
function weekStart(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00+04:00`);
  const day = d.getDay(); // 0=Sun
  const diff = (day === 0 ? -6 : 1 - day);
  d.setDate(d.getDate() + diff);
  return new Intl.DateTimeFormat('en-CA', { timeZone: UAE_TZ }).format(d);
}

/** Add `n` days to a YYYY-MM-DD string */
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

function nextDaysUAE(days: number): string[] {
  const result: string[] = [];
  for (let i = 1; i <= days; i++) result.push(addDays(todayUAE(), i));
  return result;
}

function dayOfWeekUAE(dateStr: string) {
  return new Date(`${dateStr}T12:00:00+04:00`).getDay();
}

const HOURS = Array.from({ length: 17 }, (_, i) => i + 6); // 6 AM – 10 PM

const WEEKDAYS = [
  { label: 'Mon', dow: 1 }, { label: 'Tue', dow: 2 }, { label: 'Wed', dow: 3 },
  { label: 'Thu', dow: 4 }, { label: 'Fri', dow: 5 }, { label: 'Sat', dow: 6 }, { label: 'Sun', dow: 0 },
];

// ── Component ─────────────────────────────────────────────────────────────────

export default function AdminBookingsPage() {
  const { isLoaded: isUserLoaded, user } = useUser();
  const { isLoaded: isSessionLoaded, session } = useSession();
  const isConfigured = isBookingApiConfigured();
  const getToken = useCallback(() => session?.getToken() ?? Promise.resolve(null), [session]);

  const [isAdmin, setIsAdmin]           = useState<boolean | null>(null);
  const [slots, setSlots]               = useState<AdminBookingSlot[]>([]);
  const [loading, setLoading]           = useState(true);
  const [error, setError]               = useState('');
  const [notice, setNotice]             = useState('');
  const [weekOf, setWeekOf]             = useState(() => weekStart(todayUAE()));
  const [saving, setSaving]             = useState(false);

  // Bulk
  const [bulkDays, setBulkDays]         = useState<Set<number>>(new Set());
  const [bulkHours, setBulkHours]       = useState<Set<number>>(new Set());
  const [bulkSaving, setBulkSaving]     = useState(false);
  const [bulkProgress, setBulkProgress] = useState('');
  const [showBulk, setShowBulk]         = useState(false);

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
    if (!isConfigured) { setError('Booking is not configured.'); setIsAdmin(false); setLoading(false); return; }
    let active = true;
    void loadData().finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isConfigured, loadData, ready, user]);

  // Build the 7 dates for the current week view
  const weekDates = Array.from({ length: 7 }, (_, i) => addDays(weekOf, i));

  // Map: "YYYY-MM-DD|HH" -> slot
  const slotMap = new Map<string, AdminBookingSlot>();
  for (const slot of slots) {
    const { date, hour } = isoToUAEDateHour(slot.startAt);
    slotMap.set(`${date}|${hour}`, slot);
  }

  async function toggleCell(date: string, hour: number) {
    const key = `${date}|${hour}`;
    const existing = slotMap.get(key);
    setError(''); setNotice('');

    if (existing) {
      if (existing.isBooked) return; // can't remove booked slots
      setSaving(true);
      try {
        await bookingRequest(getToken, `/slots/${encodeURIComponent(existing.id)}`, { method: 'DELETE' });
        await loadData();
        setNotice('Slot removed.');
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'Could not remove slot.');
      } finally { setSaving(false); }
    } else {
      const { startAt, endAt } = uaeHourToUtcRange(date, hour);
      if (new Date(startAt) <= new Date()) { setError('Cannot add a slot in the past.'); return; }
      setSaving(true);
      try {
        await bookingRequest(getToken, '/slots', {
          method: 'POST',
          body: JSON.stringify({ startAt, endAt }),
        });
        await loadData();
        setNotice('Slot added.');
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'Could not add slot.');
      } finally { setSaving(false); }
    }
  }

  async function addBulkSlots() {
    if (!isConfigured || bulkDays.size === 0 || bulkHours.size === 0) return;
    setError(''); setNotice(''); setBulkProgress('');
    setBulkSaving(true);
    const now = new Date();
    const existingKeys = new Set(slots.map(s => new Date(s.startAt).toISOString()));
    const toCreate: Array<{ date: string; hour: number }> = [];

    for (const date of nextDaysUAE(21)) {
      if (!bulkDays.has(dayOfWeekUAE(date))) continue;
      for (const hour of Array.from(bulkHours).sort((a, b) => a - b)) {
        const { startAt } = uaeHourToUtcRange(date, hour);
        if (new Date(startAt) <= now || existingKeys.has(new Date(startAt).toISOString())) continue;
        toCreate.push({ date, hour });
        existingKeys.add(new Date(startAt).toISOString());
      }
    }

    if (toCreate.length === 0) {
      setNotice('All selected slots already exist for the next 3 weeks.');
      setBulkSaving(false); return;
    }

    let done = 0, failed = 0;
    for (const { date, hour } of toCreate) {
      const { startAt, endAt } = uaeHourToUtcRange(date, hour);
      setBulkProgress(`Creating ${done + 1} / ${toCreate.length}…`);
      try {
        await bookingRequest(getToken, '/slots', { method: 'POST', body: JSON.stringify({ startAt, endAt }) });
        done++;
      } catch { failed++; }
    }

    setBulkProgress('');
    setNotice(failed > 0 ? `${done} created, ${failed} failed.` : `${done} slots created across the next 3 weeks.`);
    await loadData();
    setBulkSaving(false);
  }

  if (!ready || loading) return <main className="mx-auto max-w-6xl px-4 py-16 text-center text-slate-600">Loading…</main>;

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

  const bookedSlots = slots.filter(s => s.isBooked);

  return (
    <main className="min-h-[70vh] bg-slate-50 px-2 py-10 sm:px-4 sm:py-14">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-1 text-sm font-semibold uppercase tracking-wide text-indigo-600">Admin</p>
            <h1 className="text-3xl font-bold text-slate-900">Booking management</h1>
            <p className="mt-1 text-sm text-slate-500">
              Click empty cell to add a slot, click <strong>Open</strong> to remove it. Times in UAE (GST, UTC+4).
              <span className="ml-3 inline-flex items-center gap-1.5"><span className="inline-block rounded-md bg-indigo-500 px-1.5 py-0.5 text-[10px] font-semibold text-white">Open</span> Available slot</span>
              <span className="ml-3 inline-flex items-center gap-1.5"><span className="inline-block rounded-md bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">Booked</span> Student booked</span>
            </p>
          </div>
          <button
            onClick={() => setShowBulk(v => !v)}
            className="inline-flex items-center gap-2 rounded-lg border border-indigo-300 bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            <CalendarRange className="h-4 w-4" />
            {showBulk ? 'Hide bulk tool' : 'Bulk — next 3 weeks'}
          </button>
        </div>

        {error  && <p role="alert"  className="mb-4 rounded-lg border border-red-200   bg-red-50   p-3 text-sm text-red-800"  >{error}</p>}
        {notice && <p role="status" className="mb-4 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

        {/* ── Bulk panel ── */}
        {showBulk && (
          <section className="mb-6 rounded-xl border border-indigo-200 bg-indigo-50 p-5">
            <h2 className="mb-3 text-base font-bold text-indigo-900">Bulk create for next 3 weeks</h2>
            <p className="mb-3 text-sm font-semibold text-slate-700">Days of the week</p>
            <div className="mb-4 flex flex-wrap gap-2">
              {WEEKDAYS.map(({ label, dow }) => {
                const on = bulkDays.has(dow);
                return (
                  <button key={dow} type="button"
                    onClick={() => setBulkDays(p => { const n = new Set(p); on ? n.delete(dow) : n.add(dow); return n; })}
                    className={`rounded-lg border px-4 py-2 text-sm font-semibold transition-all ${on ? 'border-indigo-500 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-indigo-400'}`}>
                    {label}
                  </button>
                );
              })}
            </div>
            <p className="mb-2 text-sm font-semibold text-slate-700">Hours</p>
            <div className="mb-4 grid grid-cols-5 gap-1.5 sm:grid-cols-9">
              {HOURS.map(h => {
                const on = bulkHours.has(h);
                return (
                  <button key={h} type="button"
                    onClick={() => setBulkHours(p => { const n = new Set(p); on ? n.delete(h) : n.add(h); return n; })}
                    className={`rounded-lg border py-1.5 text-xs font-semibold transition-all ${on ? 'border-indigo-500 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-indigo-400'}`}>
                    {formatHour(h)}
                  </button>
                );
              })}
            </div>
            {bulkDays.size > 0 && bulkHours.size > 0 && (
              <p className="mb-3 text-xs text-slate-600">
                Up to <strong>{nextDaysUAE(21).filter(d => bulkDays.has(dayOfWeekUAE(d))).length * bulkHours.size}</strong> slots across the next 21 days.
              </p>
            )}
            {bulkProgress && <p className="mb-2 text-sm font-medium text-indigo-700">{bulkProgress}</p>}
            <button type="button" disabled={bulkSaving || bulkDays.size === 0 || bulkHours.size === 0}
              onClick={() => void addBulkSlots()}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
              <CalendarRange className="h-4 w-4" />
              {bulkSaving ? (bulkProgress || 'Creating…') : 'Create slots'}
            </button>
          </section>
        )}

        {/* ── Week navigation ── */}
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

        {/* ── Calendar grid ── */}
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
                <tr key={hour} className="group">
                  <td className="border-b border-r border-slate-100 bg-slate-50 py-1 text-center text-slate-400 font-normal leading-none">
                    {formatHour(hour)}
                  </td>
                  {weekDates.map(date => {
                    const slot = slotMap.get(`${date}|${hour}`);
                    const isPast = new Date(`${date}T${String(hour).padStart(2,'0')}:00:00+04:00`) <= new Date();
                    const isBooked = slot?.isBooked ?? false;
                    const hasSlot = !!slot;

                    // No slot → blank
                    if (!hasSlot) {
                      return (
                        <td key={date}
                          className={`border-b border-r border-slate-100 py-2 px-1 text-center ${isPast ? 'bg-slate-50' : 'bg-white hover:bg-green-50 cursor-pointer transition-colors'}`}
                          onClick={() => !isPast && !saving && void toggleCell(date, hour)}
                          title={isPast ? '' : 'Click to add slot'}>
                          {!isPast && <span className="invisible group-hover:visible text-slate-300 text-[10px]">+</span>}
                        </td>
                      );
                    }

                    // Booked by student
                    if (isBooked) {
                      return (
                        <td key={date} className="border-b border-r border-slate-100 bg-amber-100 py-2 px-1 text-center cursor-default"
                          title={`Booked — ${slot?.booking?.question ?? ''}`}>
                          <span className="inline-block rounded-md bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white leading-tight">Booked</span>
                        </td>
                      );
                    }

                    // Available slot (admin created, not yet booked)
                    return (
                      <td key={date}
                        className="border-b border-r border-slate-100 bg-indigo-50 py-2 px-1 text-center cursor-pointer hover:bg-red-50 transition-colors"
                        onClick={() => !saving && void toggleCell(date, hour)}
                        title="Click to remove slot">
                        <span className="inline-block rounded-md bg-indigo-500 px-1.5 py-0.5 text-[10px] font-semibold text-white leading-tight">Open</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* ── Booked slots detail ── */}
        {bookedSlots.length > 0 && (
          <section className="mt-8">
            <h2 className="mb-3 text-lg font-bold text-slate-900">
              Booked sessions <span className="text-base font-normal text-slate-500">({bookedSlots.length})</span>
            </h2>
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-xs font-semibold text-slate-500 uppercase">
                  <tr>
                    <th className="px-3 py-2 text-left">Time (UAE)</th>
                    <th className="px-3 py-2 text-left">Student question</th>
                    <th className="px-3 py-2 text-center">Meet</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {bookedSlots
                    .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime())
                    .map(slot => (
                      <tr key={slot.id} className="hover:bg-amber-50">
                        <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-800">
                          {new Intl.DateTimeFormat('en-AE', { timeZone: UAE_TZ, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(slot.startAt))}
                          <span className="text-slate-400"> – </span>
                          {new Intl.DateTimeFormat('en-AE', { timeZone: UAE_TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(slot.endAt))}
                        </td>
                        <td className="px-3 py-2 text-slate-700 max-w-xs">
                          {slot.booking?.question ?? '—'}
                          {slot.booking?.studentUserId && (
                            <span className="ml-2 text-xs text-slate-400 font-mono">{slot.booking.studentUserId.slice(0, 16)}…</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center">
                          {slot.booking?.meetLink ? (
                            <a href={slot.booking.meetLink} target="_blank" rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg bg-green-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-green-700">
                              🎥 Join
                            </a>
                          ) : <span className="text-xs text-slate-400">—</span>}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
