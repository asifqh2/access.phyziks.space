'use client';

// src/app/admin/ProgressReportsTab.tsx
// Admin tab: create/edit/delete weekly progress reports for any student.

import { useCallback, useEffect, useState } from 'react';
import { Download, Plus, Trash2, Pencil, X, Check } from 'lucide-react';

interface Report {
  id: string;
  clerkUserId: string;
  weekLabel: string;
  topicsCount: number;
  testsCount: number;
  avgScore: number | null;
  attendance: number;
  notes: string | null;
  expiresAt: string;
  createdAt: string;
}

type FormState = {
  clerkUserId: string;
  weekLabel: string;
  topicsCount: string;
  testsCount: string;
  avgScore: string;
  attendance: string;
  notes: string;
};

const EMPTY_FORM: FormState = {
  clerkUserId: '', weekLabel: '', topicsCount: '0',
  testsCount: '0', avgScore: '', attendance: '0', notes: '',
};

export default function ProgressReportsTab() {
  const [reports, setReports]   = useState<Report[]>([]);
  const [loading, setLoading]   = useState(true);
  const [error, setError]       = useState('');
  const [notice, setNotice]     = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing]   = useState<Report | null>(null);
  const [form, setForm]         = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving]     = useState(false);
  const [filterStudent, setFilterStudent] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const url = filterStudent
        ? `/api/admin/progress-reports?studentId=${encodeURIComponent(filterStudent)}`
        : '/api/admin/progress-reports';
      const res = await fetch(url);
      const data = await res.json();
      setReports(Array.isArray(data) ? data : []);
    } catch { setReports([]); }
    finally { setLoading(false); }
  }, [filterStudent]);

  useEffect(() => { void load(); }, [load]);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setShowForm(true);
  }

  function openEdit(r: Report) {
    setEditing(r);
    setForm({
      clerkUserId: r.clerkUserId,
      weekLabel:   r.weekLabel,
      topicsCount: String(r.topicsCount),
      testsCount:  String(r.testsCount),
      avgScore:    r.avgScore !== null ? String(r.avgScore) : '',
      attendance:  String(r.attendance),
      notes:       r.notes ?? '',
    });
    setShowForm(true);
  }

  async function save() {
    setError(''); setNotice(''); setSaving(true);
    const payload = {
      clerkUserId: form.clerkUserId.trim(),
      weekLabel:   form.weekLabel.trim(),
      topicsCount: parseInt(form.topicsCount) || 0,
      testsCount:  parseInt(form.testsCount)  || 0,
      avgScore:    form.avgScore !== '' ? parseFloat(form.avgScore) : null,
      attendance:  parseInt(form.attendance)  || 0,
      notes:       form.notes.trim() || null,
    };
    try {
      const url = editing ? `/api/admin/progress-reports/${editing.id}` : '/api/admin/progress-reports';
      const res = await fetch(url, {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error); }
      setNotice(editing ? 'Report updated.' : 'Report created.');
      setShowForm(false);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Failed.'); }
    finally { setSaving(false); }
  }

  async function del(id: string) {
    if (!confirm('Delete this report?')) return;
    setError(''); setNotice('');
    const res = await fetch(`/api/admin/progress-reports/${id}`, { method: 'DELETE' });
    if (res.ok) { setNotice('Deleted.'); await load(); }
    else setError('Failed to delete.');
  }

  function downloadXlsx(id: string) {
    window.open(`/api/admin/progress-reports/${id}/download`, '_blank');
  }

  const field = (key: keyof FormState, label: string, type = 'text', placeholder = '') => (
    <label className="flex flex-col gap-1 text-sm font-semibold text-slate-700">
      {label}
      <input
        type={type}
        value={form[key]}
        placeholder={placeholder}
        onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
        className="rounded-lg border border-slate-300 px-3 py-2 font-normal text-slate-900"
      />
    </label>
  );

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-xl font-bold text-slate-900">Weekly Progress Reports</h2>
        <button onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">
          <Plus className="h-4 w-4" /> New Report
        </button>
      </div>

      {error  && <p className="mb-4 rounded-lg border border-red-200   bg-red-50   p-3 text-sm text-red-800">{error}</p>}
      {notice && <p className="mb-4 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

      {/* Filter */}
      <div className="mb-4 flex items-center gap-2">
        <input
          type="text"
          placeholder="Filter by Student Clerk ID…"
          value={filterStudent}
          onChange={e => setFilterStudent(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 w-72"
        />
        {filterStudent && (
          <button onClick={() => setFilterStudent('')} className="text-slate-400 hover:text-slate-700">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Create / Edit form */}
      {showForm && (
        <div className="mb-6 rounded-xl border border-indigo-200 bg-indigo-50 p-5">
          <h3 className="mb-4 font-bold text-indigo-900">{editing ? 'Edit Report' : 'New Report'}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {!editing && field('clerkUserId', 'Student Clerk ID', 'text', 'user_xxxx')}
            {field('weekLabel',   'Week label',         'text',   'e.g. Week 1 – 30 Dec 2026')}
            {field('topicsCount', 'Topics covered',     'number')}
            {field('testsCount',  'Tests taken',        'number')}
            {field('avgScore',    'Avg score % (optional)', 'number', '0–100')}
            {field('attendance',  'Live sessions attended', 'number')}
            <label className="col-span-full flex flex-col gap-1 text-sm font-semibold text-slate-700">
              Admin notes
              <textarea
                value={form.notes}
                onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                rows={3}
                className="rounded-lg border border-slate-300 px-3 py-2 font-normal text-slate-900"
                placeholder="Optional notes visible to the student"
              />
            </label>
          </div>
          <div className="mt-4 flex gap-3">
            <button onClick={() => void save()} disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
              <Check className="h-4 w-4" /> {saving ? 'Saving…' : 'Save'}
            </button>
            <button onClick={() => setShowForm(false)}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">
              <X className="h-4 w-4" /> Cancel
            </button>
          </div>
        </div>
      )}

      {/* Table */}
      {loading ? (
        <p className="text-slate-500">Loading…</p>
      ) : reports.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-600">
          No reports yet.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-600 uppercase">
              <tr>
                <th className="px-4 py-3 text-left">Student ID</th>
                <th className="px-4 py-3 text-left">Week</th>
                <th className="px-4 py-3 text-center">Topics</th>
                <th className="px-4 py-3 text-center">Tests</th>
                <th className="px-4 py-3 text-center">Avg %</th>
                <th className="px-4 py-3 text-center">Sessions</th>
                <th className="px-4 py-3 text-left">Notes</th>
                <th className="px-4 py-3 text-center">Expires</th>
                <th className="px-4 py-3 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {reports.map(r => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono text-xs text-slate-600 max-w-[140px] truncate">{r.clerkUserId}</td>
                  <td className="px-4 py-3 font-semibold text-slate-800">{r.weekLabel}</td>
                  <td className="px-4 py-3 text-center">{r.topicsCount}</td>
                  <td className="px-4 py-3 text-center">{r.testsCount}</td>
                  <td className="px-4 py-3 text-center">{r.avgScore !== null ? `${r.avgScore.toFixed(1)}%` : '—'}</td>
                  <td className="px-4 py-3 text-center">{r.attendance}</td>
                  <td className="px-4 py-3 text-slate-600 max-w-[180px] truncate">{r.notes ?? '—'}</td>
                  <td className="px-4 py-3 text-center text-xs text-slate-500">
                    {new Date(r.expiresAt).toLocaleDateString('en-AE', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', year: 'numeric' })}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-center gap-2">
                      <button onClick={() => downloadXlsx(r.id)} title="Download Excel"
                        className="rounded-lg border border-green-300 p-1.5 text-green-700 hover:bg-green-50">
                        <Download className="h-4 w-4" />
                      </button>
                      <button onClick={() => openEdit(r)} title="Edit"
                        className="rounded-lg border border-slate-300 p-1.5 text-slate-600 hover:bg-slate-100">
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button onClick={() => void del(r.id)} title="Delete"
                        className="rounded-lg border border-red-200 p-1.5 text-red-600 hover:bg-red-50">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-400">Reports auto-delete 6 months after creation.</p>
    </div>
  );
}
