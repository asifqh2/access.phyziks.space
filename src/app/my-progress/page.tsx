'use client';

// src/app/my-progress/page.tsx
// Student page: view weekly progress reports and completion certificates.

import { useEffect, useState } from 'react';
import { Download, Award, FileSpreadsheet, AlertCircle } from 'lucide-react';

interface Report {
  id: string;
  weekLabel: string;
  topicsCount: number;
  testsCount: number;
  avgScore: number | null;
  attendance: number;
  notes: string | null;
  expiresAt: string;
  createdAt: string;
}

interface Certificate {
  id: string;
  studentName: string;
  courseTitle: string;
  issuedAt: string;
}

function fmt(iso: string) {
  return new Date(iso).toLocaleDateString('en-AE', {
    timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', year: 'numeric',
  });
}

export default function MyProgressPage() {
  const [reports, setReports]   = useState<Report[]>([]);
  const [certs, setCerts]       = useState<Certificate[]>([]);
  const [loading, setLoading]   = useState(true);
  const [error, setError]       = useState('');

  useEffect(() => {
    async function load() {
      try {
        const [rRes, cRes] = await Promise.all([
          fetch('/api/progress-reports'),
          fetch('/api/certificates'),
        ]);
        if (rRes.status === 401 || cRes.status === 401) {
          setError('Sign in to view your progress.');
          return;
        }
        const [rData, cData] = await Promise.all([rRes.json(), cRes.json()]);
        setReports(Array.isArray(rData) ? rData : []);
        setCerts(Array.isArray(cData) ? cData : []);
      } catch {
        setError('Could not load your progress. Please try again.');
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  function downloadReport(id: string) {
    window.open(`/api/progress-reports/${id}/download`, '_blank');
  }

  function printCert(cert: Certificate) {
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<title>Certificate – ${cert.studentName}</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Cinzel:wght@400;700&family=Crimson+Text:ital,wght@0,400;0,600;1,400&display=swap');
  * { margin:0; padding:0; box-sizing:border-box; }
  body { background:#f5f0e8; display:flex; align-items:center; justify-content:center; min-height:100vh; font-family:'Crimson Text', serif; }
  .cert { background:#fff; width:900px; padding:60px 80px; border:3px solid #c8a84b; outline:6px solid #f5f0e8; outline-offset:-12px; text-align:center; }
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
  @media print { body { background:#fff; } }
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

  if (loading) {
    return <main className="mx-auto max-w-4xl px-4 py-16 text-center text-slate-600">Loading your progress…</main>;
  }

  return (
    <main className="min-h-[70vh] bg-slate-50 px-4 py-10 sm:py-14">
      <div className="mx-auto max-w-4xl">
        <p className="mb-2 text-sm font-semibold uppercase tracking-wide text-indigo-600">My Progress</p>
        <h1 className="text-3xl font-bold text-slate-900">Reports &amp; Certificates</h1>
        <p className="mt-2 text-slate-500">Your weekly progress reports and completion certificates are shown here.</p>

        {error && (
          <p role="alert" className="mt-6 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">
            <AlertCircle className="h-5 w-5 shrink-0" /> {error}
          </p>
        )}

        {/* ── Certificates ── */}
        <section className="mt-10">
          <h2 className="mb-4 flex items-center gap-2 text-xl font-bold text-slate-900">
            <Award className="h-5 w-5 text-amber-500" /> Certificates
          </h2>
          {certs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
              No certificates issued yet.
            </div>
          ) : (
            <div className="space-y-3">
              {certs.map(c => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
                  <div>
                    <p className="font-semibold text-slate-900">{c.courseTitle}</p>
                    <p className="text-sm text-slate-500">Issued to {c.studentName} · {fmt(c.issuedAt)}</p>
                  </div>
                  <button onClick={() => printCert(c)}
                    className="inline-flex items-center gap-2 rounded-lg border border-amber-400 bg-white px-4 py-2 text-sm font-semibold text-amber-700 hover:bg-amber-50">
                    <Award className="h-4 w-4" /> View &amp; Print
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* ── Progress Reports ── */}
        <section className="mt-10">
          <h2 className="mb-4 flex items-center gap-2 text-xl font-bold text-slate-900">
            <FileSpreadsheet className="h-5 w-5 text-indigo-500" /> Weekly Progress Reports
          </h2>
          {reports.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
              No progress reports yet. Reports are added by your instructor each week.
            </div>
          ) : (
            <div className="space-y-3">
              {reports.map(r => (
                <div key={r.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <p className="font-semibold text-slate-900">{r.weekLabel}</p>
                      <p className="text-xs text-slate-400 mt-0.5">Report date: {fmt(r.createdAt)} · Expires: {fmt(r.expiresAt)}</p>
                    </div>
                    <button onClick={() => downloadReport(r.id)}
                      className="inline-flex items-center gap-2 rounded-lg border border-indigo-300 bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-100">
                      <Download className="h-4 w-4" /> Download Excel
                    </button>
                  </div>

                  {/* Stats grid */}
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {[
                      { label: 'Topics covered', value: r.topicsCount },
                      { label: 'Tests taken',    value: r.testsCount },
                      { label: 'Avg score',      value: r.avgScore !== null ? `${r.avgScore.toFixed(1)}%` : '—' },
                      { label: 'Live sessions',  value: r.attendance },
                    ].map(stat => (
                      <div key={stat.label} className="rounded-lg bg-slate-50 p-3 text-center">
                        <p className="text-2xl font-bold text-indigo-700">{stat.value}</p>
                        <p className="text-xs text-slate-500 mt-0.5">{stat.label}</p>
                      </div>
                    ))}
                  </div>

                  {r.notes && (
                    <p className="mt-3 rounded-lg border border-slate-100 bg-slate-50 p-3 text-sm text-slate-700">
                      <span className="font-semibold">Instructor notes:</span> {r.notes}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <p className="mt-8 flex items-start gap-2 text-xs text-slate-400">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          Progress reports are automatically removed 6 months after they are created.
        </p>
      </div>
    </main>
  );
}
