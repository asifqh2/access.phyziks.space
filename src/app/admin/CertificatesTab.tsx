'use client';

// src/app/admin/CertificatesTab.tsx
// Admin tab: generate and manage completion certificates.

import { useCallback, useEffect, useState } from 'react';
import { Award, Download, Plus, Trash2, X, Check } from 'lucide-react';

interface Certificate {
  id: string;
  clerkUserId: string;
  studentName: string;
  courseTitle: string;
  issuedAt: string;
  notes: string | null;
}

type FormState = {
  clerkUserId: string;
  studentName: string;
  courseTitle: string;
  notes: string;
};

const EMPTY_FORM: FormState = { clerkUserId: '', studentName: '', courseTitle: '', notes: '' };

export default function CertificatesTab() {
  const [certs, setCerts]       = useState<Certificate[]>([]);
  const [loading, setLoading]   = useState(true);
  const [error, setError]       = useState('');
  const [notice, setNotice]     = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm]         = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving]     = useState(false);
  const [filterStudent, setFilterStudent] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const url = filterStudent
        ? `/api/admin/certificates?studentId=${encodeURIComponent(filterStudent)}`
        : '/api/admin/certificates';
      const res = await fetch(url);
      const data = await res.json();
      setCerts(Array.isArray(data) ? data : []);
    } catch { setCerts([]); }
    finally { setLoading(false); }
  }, [filterStudent]);

  useEffect(() => { void load(); }, [load]);

  async function generate() {
    setError(''); setNotice(''); setSaving(true);
    try {
      const res = await fetch('/api/admin/certificates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clerkUserId: form.clerkUserId.trim(),
          studentName: form.studentName.trim(),
          courseTitle: form.courseTitle.trim(),
          notes:       form.notes.trim() || null,
        }),
      });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error); }
      setNotice('Certificate generated.');
      setShowForm(false);
      setForm(EMPTY_FORM);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Failed.'); }
    finally { setSaving(false); }
  }

  async function del(id: string) {
    if (!confirm('Delete this certificate?')) return;
    setError(''); setNotice('');
    const res = await fetch(`/api/admin/certificates/${id}`, { method: 'DELETE' });
    if (res.ok) { setNotice('Deleted.'); await load(); }
    else setError('Failed to delete.');
  }

  function downloadCert(cert: Certificate) {
    // Generate a simple printable HTML certificate in a new window
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<title>Certificate – ${cert.studentName}</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Cinzel:wght@400;700&family=Crimson+Text:ital,wght@0,400;0,600;1,400&display=swap');
  * { margin:0; padding:0; box-sizing:border-box; }
  body { background:#f5f0e8; display:flex; align-items:center; justify-content:center; min-height:100vh; font-family:'Crimson Text', serif; }
  .cert { background:#fff; width:900px; padding:60px 80px; border:3px solid #c8a84b; outline:6px solid #f5f0e8; outline-offset:-12px; text-align:center; position:relative; }
  .logo { font-size:13px; font-weight:600; color:#6366f1; letter-spacing:3px; text-transform:uppercase; margin-bottom:32px; }
  h1 { font-family:'Cinzel', serif; font-size:48px; color:#1e1b4b; margin-bottom:8px; }
  .sub { font-size:16px; color:#6b7280; margin-bottom:40px; letter-spacing:1px; }
  .presented { font-size:16px; color:#6b7280; margin-bottom:12px; }
  .name { font-family:'Cinzel', serif; font-size:36px; color:#c8a84b; border-bottom:2px solid #c8a84b; display:inline-block; padding:0 24px 8px; margin-bottom:32px; }
  .for { font-size:17px; color:#374151; margin-bottom:8px; }
  .course { font-size:22px; font-weight:600; color:#1e1b4b; margin-bottom:40px; }
  .footer { display:flex; justify-content:space-between; margin-top:48px; align-items:flex-end; }
  .sig { text-align:center; }
  .sig-line { width:160px; border-top:1px solid #374151; margin:0 auto 6px; }
  .sig-label { font-size:12px; color:#6b7280; }
  .issued { font-size:12px; color:#9ca3af; margin-top:32px; }
  @media print { body { background:#fff; } .cert { border:3px solid #c8a84b; } }
</style>
</head>
<body>
<div class="cert">
  <div class="logo">Phyziks.Space</div>
  <h1>Certificate of Completion</h1>
  <div class="sub">This is to certify that</div>
  <div class="presented">the following student has successfully completed</div>
  <div class="name">${cert.studentName}</div>
  <div class="for">the course</div>
  <div class="course">${cert.courseTitle}</div>
  <div class="footer">
    <div class="sig">
      <div class="sig-line"></div>
      <div class="sig-label">Instructor Signature</div>
    </div>
    <div class="sig">
      <div class="sig-line"></div>
      <div class="sig-label">Date: ${new Date(cert.issuedAt).toLocaleDateString('en-AE', { day:'numeric', month:'long', year:'numeric' })}</div>
    </div>
  </div>
  <div class="issued">Certificate ID: ${cert.id}</div>
</div>
<script>window.onload=()=>window.print();</script>
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html' });
    const url  = URL.createObjectURL(blob);
    const win  = window.open(url, '_blank');
    if (win) win.focus();
  }

  const field = (key: keyof FormState, label: string, placeholder = '') => (
    <label className="flex flex-col gap-1 text-sm font-semibold text-slate-700">
      {label}
      <input
        type="text"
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
        <h2 className="text-xl font-bold text-slate-900">Completion Certificates</h2>
        <button onClick={() => { setForm(EMPTY_FORM); setShowForm(true); }}
          className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700">
          <Plus className="h-4 w-4" /> Generate Certificate
        </button>
      </div>

      {error  && <p className="mb-4 rounded-lg border border-red-200   bg-red-50   p-3 text-sm text-red-800">{error}</p>}
      {notice && <p className="mb-4 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

      {/* Filter */}
      <div className="mb-4 flex items-center gap-2">
        <input type="text" placeholder="Filter by Student Clerk ID…" value={filterStudent}
          onChange={e => setFilterStudent(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 w-72" />
        {filterStudent && (
          <button onClick={() => setFilterStudent('')} className="text-slate-400 hover:text-slate-700">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Form */}
      {showForm && (
        <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-5">
          <h3 className="mb-4 font-bold text-amber-900">Generate New Certificate</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {field('clerkUserId', 'Student Clerk ID', 'user_xxxx')}
            {field('studentName', 'Student name (printed on certificate)', 'e.g. Ahmed Al Mansouri')}
            {field('courseTitle', 'Course title', 'e.g. Physics – Class 12 (CBSE)')}
            <label className="col-span-full flex flex-col gap-1 text-sm font-semibold text-slate-700">
              Internal notes (not shown on certificate)
              <input type="text" value={form.notes}
                onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                className="rounded-lg border border-slate-300 px-3 py-2 font-normal text-slate-900"
                placeholder="Optional" />
            </label>
          </div>
          <div className="mt-4 flex gap-3">
            <button onClick={() => void generate()} disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50">
              <Check className="h-4 w-4" /> {saving ? 'Generating…' : 'Generate'}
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
      ) : certs.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-600">
          No certificates generated yet.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-600 uppercase">
              <tr>
                <th className="px-4 py-3 text-left">Student ID</th>
                <th className="px-4 py-3 text-left">Name</th>
                <th className="px-4 py-3 text-left">Course</th>
                <th className="px-4 py-3 text-center">Issued</th>
                <th className="px-4 py-3 text-left">Notes</th>
                <th className="px-4 py-3 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {certs.map(c => (
                <tr key={c.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono text-xs text-slate-600 max-w-[140px] truncate">{c.clerkUserId}</td>
                  <td className="px-4 py-3 font-semibold text-slate-800">{c.studentName}</td>
                  <td className="px-4 py-3 text-slate-700">{c.courseTitle}</td>
                  <td className="px-4 py-3 text-center text-xs text-slate-500">
                    {new Date(c.issuedAt).toLocaleDateString('en-AE', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', year: 'numeric' })}
                  </td>
                  <td className="px-4 py-3 text-slate-500 max-w-[160px] truncate">{c.notes ?? '—'}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-center gap-2">
                      <button onClick={() => downloadCert(c)} title="Download / Print certificate"
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300 px-2 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-50">
                        <Award className="h-3.5 w-3.5" /> Certificate
                      </button>
                      <button onClick={() => void del(c.id)} title="Delete"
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
      <p className="mt-3 text-xs text-slate-400">Certificates have no expiry. Generate only after the student has completed the course.</p>
    </div>
  );
}
