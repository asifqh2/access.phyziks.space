// src/app/dashboard/my-tests/page.tsx
//
// Student "My Tests" dashboard — server component.
//
// Shows:
//   • Every chapter the student has purchased access to (or is free)
//   • Per-chapter: test-panel status, exam count, attempt stats
//   • Per-exam: best score, attempt count, pass/fail, link to take/retake the test
//   • Chapters with testPanelEnabled=false shown with a "Not yet available" notice
//   • Chapters with no exams shown with an info note

import { auth }        from '@clerk/nextjs/server';
import { redirect }    from 'next/navigation';
import Link            from 'next/link';
import { prisma }      from '@/lib/prisma';
import { isAdmin }     from '@/lib/auth-helpers';
import {
  ChevronRight, ClipboardList, Trophy, Clock, Lock,
  CheckCircle2, XCircle, BarChart2, Play, RotateCcw,
  BookOpen, Sigma, Star, AlertCircle, ArrowLeft,
} from 'lucide-react';
import type { MyTestChapter, MyTestExam } from '@/app/api/dashboard/my-tests/route';

export const dynamic = 'force-dynamic';

// ─────────────────────────────────────────────────────────────────────────────
// DB query (same logic as the API route, avoids internal HTTP round-trip)
// ─────────────────────────────────────────────────────────────────────────────

async function getMyTestsData(userId: string, adminUser: boolean): Promise<MyTestChapter[]> {
  const now = new Date();

  type ChapterAccess = { chapterId: string; expiresAt: Date | null };
  const chapterAccess: ChapterAccess[] = [];

  if (adminUser) {
    const chapters = await prisma.chapter.findMany({
      where: { isActive: true },
      select: { id: true },
    });
    chapters.forEach((c) => chapterAccess.push({ chapterId: c.id, expiresAt: null }));
  } else {
    const entitlements = await prisma.entitlement.findMany({
      where: {
        clerkUserId: userId,
        status: 'ACTIVE',
        OR: [{ isPermanent: true }, { expiresAt: { gt: now } }],
      },
      include: {
        plan: {
          include: {
            completePackageItems: { select: { chapterId: true, subjectId: true } },
          },
        },
        chapter: { select: { id: true } },
        subject: { select: { chapters: { where: { isActive: true }, select: { id: true } } } },
      },
    });

    const seen = new Set<string>();
    const addChapter = (cid: string, expiry: Date | null) => {
      if (!seen.has(cid)) {
        seen.add(cid);
        chapterAccess.push({ chapterId: cid, expiresAt: expiry });
      }
    };

    for (const e of entitlements) {
      const expiry = e.expiresAt;
      if (e.scopeType === 'CHAPTER' && e.chapterId) {
        addChapter(e.chapterId, expiry);
      } else if (e.scopeType === 'SUBJECT' && e.subject) {
        e.subject.chapters.forEach((c) => addChapter(c.id, expiry));
      } else if (e.scopeType === 'COMPLETE' || e.scopeType === 'CONFIGURABLE') {
        for (const item of e.plan.completePackageItems) {
          if (item.chapterId) addChapter(item.chapterId, expiry);
        }
      }
    }

    // Free chapters
    const freeChapters = await prisma.chapter.findMany({
      where: { isActive: true, isFree: true },
      select: { id: true },
    });
    freeChapters.forEach((c) => {
      if (!seen.has(c.id)) {
        seen.add(c.id);
        chapterAccess.push({ chapterId: c.id, expiresAt: null });
      }
    });
  }

  if (chapterAccess.length === 0) return [];

  const accessibleChapterIds = chapterAccess.map((a) => a.chapterId);
  const expiryByChapterId    = new Map(chapterAccess.map((a) => [a.chapterId, a.expiresAt]));

  const chapters = await prisma.chapter.findMany({
    where: { id: { in: accessibleChapterIds }, isActive: true },
    orderBy: [
      { subject: { class: { sortOrder: 'asc' } } },
      { subject: { sortOrder: 'asc' } },
      { sortOrder: 'asc' },
    ],
    include: {
      subject: {
        select: { id: true, name: true, class: { select: { name: true } } },
      },
      exams: {
        where:   { isActive: true },
        orderBy: { sortOrder: 'asc' },
        include: {
          questions: { select: { id: true } },
          topic:     { select: { id: true, title: true } },
          subtopic:  { select: { id: true, title: true } },
        },
      },
    },
  });

  const allExamIds = chapters.flatMap((ch) => ch.exams.map((e) => e.id));
  const attempts = allExamIds.length > 0
    ? await prisma.examAttempt.findMany({
        where: { clerkUserId: userId, examId: { in: allExamIds } },
        select: { id: true, examId: true, score: true, totalMarks: true, percentage: true, passed: true, completedAt: true },
        orderBy: { completedAt: 'desc' },
      })
    : [];

  const attemptsByExam = new Map<string, typeof attempts>();
  for (const a of attempts) {
    if (!attemptsByExam.has(a.examId)) attemptsByExam.set(a.examId, []);
    attemptsByExam.get(a.examId)!.push(a);
  }

  return chapters.map((ch) => {
    const exams: MyTestExam[] = ch.exams.map((exam) => {
      const examAttempts = attemptsByExam.get(exam.id) ?? [];
      const best         = [...examAttempts].sort((a, b) => b.percentage - a.percentage)[0] ?? null;
      const avgPct       = examAttempts.length > 0
        ? Math.round(examAttempts.reduce((s, a) => s + a.percentage, 0) / examAttempts.length)
        : 0;

      return {
        examId:       exam.id,
        examTitle:    exam.title,
        scope:        exam.subtopicId ? 'subtopic' : exam.topicId ? 'topic' : 'chapter',
        scopeLabel:   exam.subtopic?.title ?? exam.topic?.title ?? ch.name,
        questionCount: exam.questions.length,
        timeLimit:    exam.timeLimit,
        passingScore: exam.passingScore,
        bestAttempt: best ? {
          attemptId:   best.id,
          score:       best.score,
          totalMarks:  best.totalMarks,
          percentage:  Math.round(best.percentage),
          passed:      best.passed,
          completedAt: best.completedAt.toISOString(),
        } : null,
        attemptCount: examAttempts.length,
        avgPct,
      };
    });

    const allAttempts = ch.exams.flatMap((e) => attemptsByExam.get(e.id) ?? []);
    const total       = allAttempts.length;

    return {
      chapterId:        ch.id,
      chapterName:      ch.name,
      chapterSlug:      ch.slug,
      subjectId:        ch.subjectId,
      subjectName:      ch.subject.name,
      className:        ch.subject.class.name,
      isFree:           ch.isFree,
      testPanelEnabled: ch.testPanelEnabled,
      expiresAt:        expiryByChapterId.get(ch.id)?.toISOString() ?? null,
      examCount:        ch.exams.length,
      attemptCount:     total,
      avgPct:  total > 0 ? Math.round(allAttempts.reduce((s, a) => s + a.percentage, 0) / total) : 0,
      bestPct: total > 0 ? Math.round(Math.max(...allAttempts.map((a) => a.percentage))) : 0,
      passRate: total > 0 ? Math.round(allAttempts.filter((a) => a.passed).length / total * 100) : 0,
      exams,
    };
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

function expiryColor(iso: string | null) {
  if (!iso) return 'text-emerald-700 bg-emerald-50 border-emerald-200';
  const days = Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);
  if (days <= 7)  return 'text-red-700 bg-red-50 border-red-200';
  if (days <= 30) return 'text-amber-700 bg-amber-50 border-amber-200';
  return 'text-slate-600 bg-slate-50 border-slate-200';
}

function pctColor(pct: number) {
  if (pct >= 80) return 'text-emerald-700';
  if (pct >= 50) return 'text-amber-600';
  return 'text-red-600';
}

function pctBarColor(pct: number) {
  if (pct >= 80) return 'bg-emerald-500';
  if (pct >= 50) return 'bg-amber-500';
  return 'bg-red-500';
}

// ─────────────────────────────────────────────────────────────────────────────
// Sub-components
// ─────────────────────────────────────────────────────────────────────────────

function StatBadge({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`flex flex-col items-center rounded-xl px-3 py-2 ${highlight ? 'bg-violet-50 border border-violet-100' : 'bg-slate-50 border border-slate-100'}`}>
      <span className={`text-lg font-extrabold ${highlight ? 'text-violet-700' : 'text-slate-800'}`}>{value}</span>
      <span className="text-xs text-slate-500 mt-0.5 whitespace-nowrap">{label}</span>
    </div>
  );
}

function ExamRow({ exam, chapterSlug }: { exam: MyTestExam; chapterSlug: string }) {
  const hasAttempt  = !!exam.bestAttempt;
  const passed      = exam.bestAttempt?.passed ?? false;
  const pct         = exam.bestAttempt?.percentage ?? 0;

  return (
    <div className="border border-slate-100 rounded-xl bg-white hover:border-indigo-200 hover:shadow-sm transition-all group">
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 px-4 py-3">
        {/* Scope label + exam title */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 mb-0.5">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              {exam.scope === 'chapter' ? 'Chapter' : exam.scope === 'topic' ? 'Topic' : 'Subtopic'}
            </span>
            <ChevronRight className="h-3 w-3 text-slate-300" />
            <span className="text-xs text-slate-500 truncate">{exam.scopeLabel}</span>
          </div>
          <p className="font-semibold text-slate-800 truncate">{exam.examTitle}</p>
          <div className="flex items-center gap-3 mt-1 text-xs text-slate-500">
            <span className="flex items-center gap-1">
              <Sigma className="h-3 w-3" />
              {exam.questionCount} Qs
            </span>
            {exam.timeLimit > 0 && (
              <span className="flex items-center gap-1">
                <Clock className="h-3 w-3" />
                {exam.timeLimit} min
              </span>
            )}
            <span>Pass: {exam.passingScore}%</span>
          </div>
        </div>

        {/* Result */}
        <div className="flex items-center gap-3 flex-shrink-0">
          {hasAttempt ? (
            <>
              <div className="text-right">
                <div className={`flex items-center gap-1 text-sm font-bold ${pctColor(pct)}`}>
                  {passed
                    ? <CheckCircle2 className="h-4 w-4" />
                    : <XCircle className="h-4 w-4" />}
                  {pct}%
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  {exam.bestAttempt!.score}/{exam.bestAttempt!.totalMarks} marks
                </p>
                <p className="text-xs text-slate-400">
                  {exam.attemptCount} attempt{exam.attemptCount !== 1 ? 's' : ''}
                </p>
              </div>
              {/* Progress ring */}
              <div className="relative w-10 h-10 flex-shrink-0">
                <svg className="w-10 h-10 -rotate-90" viewBox="0 0 36 36">
                  <circle cx="18" cy="18" r="14" fill="none" stroke="#e2e8f0" strokeWidth="3.5" />
                  <circle
                    cx="18" cy="18" r="14" fill="none"
                    stroke={pct >= 80 ? '#10b981' : pct >= 50 ? '#f59e0b' : '#ef4444'}
                    strokeWidth="3.5"
                    strokeDasharray={`${(pct / 100) * 87.96} 87.96`}
                    strokeLinecap="round"
                  />
                </svg>
                <span className={`absolute inset-0 flex items-center justify-center text-[9px] font-bold ${pctColor(pct)}`}>
                  {pct}
                </span>
              </div>
            </>
          ) : (
            <span className="text-xs text-slate-400 italic">Not attempted</span>
          )}

          {/* Action button */}
          <Link
            href={`/courses/${chapterSlug}/exam`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white
              hover:bg-indigo-700 transition-colors flex-shrink-0"
          >
            {hasAttempt
              ? <><RotateCcw className="h-3 w-3" />Retake</>
              : <><Play className="h-3 w-3" />Start</>}
          </Link>
        </div>
      </div>

      {/* Best attempt details bar */}
      {hasAttempt && (
        <div className="px-4 py-2 border-t border-slate-50 flex items-center gap-4 text-xs text-slate-500 bg-slate-50/60 rounded-b-xl">
          <span>Best: <strong className={pctColor(pct)}>{pct}%</strong></span>
          <span>Avg: <strong>{exam.avgPct}%</strong></span>
          <span>Last attempt: {fmtDate(exam.bestAttempt!.completedAt)} at {fmtTime(exam.bestAttempt!.completedAt)}</span>
        </div>
      )}
    </div>
  );
}

function ChapterCard({ chapter }: { chapter: MyTestChapter }) {
  const hasStats    = chapter.attemptCount > 0;
  const expiryLabel = chapter.isFree
    ? 'Free'
    : chapter.expiresAt
    ? `Expires ${fmtDate(chapter.expiresAt)}`
    : 'Permanent';

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      {/* Chapter header */}
      <div className="px-5 py-4 bg-gradient-to-r from-slate-50 to-white border-b border-slate-100">
        <div className="flex flex-col sm:flex-row sm:items-start gap-3">
          <div className="flex-1 min-w-0">
            {/* Breadcrumb */}
            <p className="text-xs text-slate-400 flex items-center gap-1 mb-1">
              <span>{chapter.className}</span>
              <ChevronRight className="h-3 w-3" />
              <span>{chapter.subjectName}</span>
            </p>
            <h2 className="text-base font-bold text-slate-900 truncate">{chapter.chapterName}</h2>
          </div>

          {/* Expiry pill */}
          <span className={`text-xs font-semibold px-2.5 py-1 rounded-full border flex-shrink-0 self-start ${expiryColor(chapter.isFree ? null : chapter.expiresAt)}`}>
            {expiryLabel}
          </span>
        </div>

        {/* Stats row */}
        {hasStats && (
          <div className="mt-3 flex items-center gap-2 flex-wrap">
            <StatBadge label="Attempts"    value={String(chapter.attemptCount)} />
            <StatBadge label="Avg Score"   value={`${chapter.avgPct}%`} />
            <StatBadge label="Best Score"  value={`${chapter.bestPct}%`} highlight />
            <StatBadge label="Pass Rate"   value={`${chapter.passRate}%`} />

            {/* Overall progress bar */}
            <div className="flex-1 min-w-[120px]">
              <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                <span>Best score</span>
                <span className={`font-semibold ${pctColor(chapter.bestPct)}`}>{chapter.bestPct}%</span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-2 rounded-full transition-all ${pctBarColor(chapter.bestPct)}`}
                  style={{ width: `${chapter.bestPct}%` }}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Body */}
      <div className="px-5 py-4">
        {/* Test panel disabled */}
        {!chapter.testPanelEnabled ? (
          <div className="flex items-start gap-3 rounded-xl bg-slate-50 border border-slate-200 px-4 py-3">
            <Lock className="h-4 w-4 text-slate-400 flex-shrink-0 mt-0.5" />
            <p className="text-sm text-slate-500">
              Tests for this chapter are not yet available. Check back later.
            </p>
          </div>
        ) : chapter.exams.length === 0 ? (
          /* Test panel enabled but no exams created */
          <div className="flex items-start gap-3 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3">
            <AlertCircle className="h-4 w-4 text-amber-500 flex-shrink-0 mt-0.5" />
            <p className="text-sm text-amber-700">
              No exams have been added for this chapter yet.
            </p>
          </div>
        ) : (
          /* Exam list */
          <div className="space-y-2">
            {chapter.exams.map((exam) => (
              <ExamRow key={exam.examId} exam={exam} chapterSlug={chapter.chapterSlug} />
            ))}

            {/* Go to full test panel */}
            <div className="pt-1 flex justify-end">
              <Link
                href={`/courses/${chapter.chapterSlug}/exam`}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800 transition-colors"
              >
                Open full test panel
                <ChevronRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Summary bar at top
// ─────────────────────────────────────────────────────────────────────────────

function SummaryBar({ chapters }: { chapters: MyTestChapter[] }) {
  const totalExams      = chapters.reduce((s, c) => s + c.examCount, 0);
  const totalAttempts   = chapters.reduce((s, c) => s + c.attemptCount, 0);
  const attempted       = chapters.filter((c) => c.attemptCount > 0);
  const overallAvg = attempted.length > 0
    ? Math.round(attempted.reduce((s, c) => s + c.avgPct, 0) / attempted.length)
    : 0;
  const overallBest = attempted.length > 0
    ? Math.max(...attempted.map((c) => c.bestPct))
    : 0;

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {[
        { icon: BookOpen,      label: 'Subjects',        value: new Set(chapters.map((c) => c.subjectId)).size },
        { icon: ClipboardList, label: 'Total Exams',     value: totalExams },
        { icon: BarChart2,     label: 'Total Attempts',  value: totalAttempts },
        { icon: Trophy,        label: 'Best Score',      value: overallBest > 0 ? `${overallBest}%` : '—' },
      ].map(({ icon: Icon, label, value }) => (
        <div key={label} className="rounded-2xl border border-slate-200 bg-white px-4 py-4 flex items-center gap-3 shadow-sm">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 flex-shrink-0">
            <Icon className="h-5 w-5 text-indigo-600" />
          </div>
          <div>
            <p className="text-xl font-extrabold text-slate-900">{value}</p>
            <p className="text-xs text-slate-500">{label}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Page
// ─────────────────────────────────────────────────────────────────────────────

export default async function MyTestsPage() {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');

  const adminUser = await isAdmin();
  const chapters  = await getMyTestsData(userId, adminUser);

  // Group chapters by subject for display
  type SubjectGroup = {
    subjectId:   string;
    subjectName: string;
    className:   string;
    chapters:    MyTestChapter[];
  };

  const subjectMap = new Map<string, SubjectGroup>();
  for (const ch of chapters) {
    if (!subjectMap.has(ch.subjectId)) {
      subjectMap.set(ch.subjectId, {
        subjectId:   ch.subjectId,
        subjectName: ch.subjectName,
        className:   ch.className,
        chapters:    [],
      });
    }
    subjectMap.get(ch.subjectId)!.chapters.push(ch);
  }
  const subjectGroups = [...subjectMap.values()];

  return (
    <main className="min-h-screen bg-slate-50 pb-16">

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div className="bg-gradient-to-r from-violet-700 to-indigo-800 text-white py-10">
        <div className="container mx-auto max-w-5xl px-4">
          {/* Back link */}
          <Link href="/dashboard" className="inline-flex items-center gap-1.5 text-violet-300 hover:text-white text-sm mb-4 transition-colors">
            <ArrowLeft className="h-4 w-4" />
            Back to Dashboard
          </Link>
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 flex-shrink-0">
              <ClipboardList className="h-6 w-6 text-white" />
            </div>
            <div>
              <p className="text-violet-300 text-sm font-semibold uppercase tracking-widest">Practice</p>
              <h1 className="text-3xl font-extrabold">My Tests</h1>
            </div>
          </div>
          <p className="mt-2 text-violet-200 text-sm">
            All your purchased chapters, exam links, and attempt history in one place.
          </p>
        </div>
      </div>

      <div className="container mx-auto max-w-5xl px-4 mt-8 space-y-8">

        {/* ── No access state ───────────────────────────────────────────────── */}
        {chapters.length === 0 && (
          <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-white p-12 text-center">
            <ClipboardList className="h-12 w-12 text-slate-300 mx-auto mb-4" />
            <h3 className="text-lg font-bold text-slate-900">No purchased chapters yet</h3>
            <p className="text-slate-500 mt-2 mb-6">
              Purchase a chapter or subject plan to unlock practice exams.
            </p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
              <Link
                href="/pricing"
                className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-6 py-3 font-semibold text-white hover:bg-violet-700 transition-colors"
              >
                View Plans
              </Link>
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 rounded-xl border-2 border-slate-200 px-6 py-3 font-semibold text-slate-700 hover:border-slate-300 transition-colors"
              >
                Go to Dashboard
              </Link>
            </div>
          </div>
        )}

        {/* ── Summary stats ─────────────────────────────────────────────────── */}
        {chapters.length > 0 && <SummaryBar chapters={chapters} />}

        {/* ── Subject groups ─────────────────────────────────────────────────── */}
        {subjectGroups.map((group) => (
          <section key={group.subjectId}>
            {/* Subject heading */}
            <div className="flex items-center gap-2 mb-4">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-100 flex-shrink-0">
                <Star className="h-4 w-4 text-indigo-600" />
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">{group.className}</p>
                <h2 className="text-base font-bold text-slate-900 leading-tight">{group.subjectName}</h2>
              </div>
            </div>

            <div className="space-y-4">
              {group.chapters.map((chapter) => (
                <ChapterCard key={chapter.chapterId} chapter={chapter} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
