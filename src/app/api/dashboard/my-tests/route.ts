// src/app/api/dashboard/my-tests/route.ts
//
// GET /api/dashboard/my-tests
//
// Returns the student's accessible chapters (from active entitlements) with:
//   - Subject + class context
//   - Whether testPanelEnabled
//   - List of exams per chapter with the student's best attempt
//   - Overall chapter-level stats (attempts, avg %, best %, pass rate)
//
// Security: only data the calling user is entitled to access is returned.

import { NextResponse }   from 'next/server';
import { auth }          from '@clerk/nextjs/server';
import { prisma }        from '@/lib/prisma';
import { isAdmin }       from '@/lib/auth-helpers';

export const dynamic = 'force-dynamic';

export interface MyTestExam {
  examId:       string;
  examTitle:    string;
  scope:        'chapter' | 'topic' | 'subtopic';
  scopeLabel:   string;          // topic/subtopic title, or chapter name
  questionCount: number;
  timeLimit:    number;          // minutes; 0 = unlimited
  passingScore: number;          // percentage
  bestAttempt:  {
    attemptId:   string;
    score:       number;
    totalMarks:  number;
    percentage:  number;
    passed:      boolean;
    completedAt: string;         // ISO
  } | null;
  attemptCount: number;
  avgPct:       number;          // 0 if no attempts
}

export interface MyTestChapter {
  chapterId:        string;
  chapterName:      string;
  chapterSlug:      string;
  subjectId:        string;
  subjectName:      string;
  className:        string;
  isFree:           boolean;
  testPanelEnabled: boolean;
  expiresAt:        string | null;   // null = permanent / free
  examCount:        number;
  attemptCount:     number;
  avgPct:           number;
  bestPct:          number;
  passRate:         number;
  exams:            MyTestExam[];
}

export interface MyTestsData {
  chapters: MyTestChapter[];
}

export async function GET() {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const now      = new Date();
  const adminUser = await isAdmin();

  // ── 1. Resolve accessible chapter IDs ────────────────────────────────────
  // For admins: all active chapters with testPanelEnabled.
  // For students: chapters covered by their active, non-expired entitlements.

  type ChapterAccess = { chapterId: string; expiresAt: Date | null };
  const chapterAccess: ChapterAccess[] = [];

  if (adminUser) {
    // Admins see every test-panel chapter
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
            completePackageItems: {
              select: { chapterId: true, subjectId: true },
            },
          },
        },
        chapter: { select: { id: true } },
        subject: {
          select: {
            chapters: {
              where: { isActive: true },
              select: { id: true },
            },
          },
        },
      },
    });

    const seen = new Set<string>();

    for (const e of entitlements) {
      const expiry = e.expiresAt;

      const addChapter = (cid: string) => {
        if (!seen.has(cid)) {
          seen.add(cid);
          chapterAccess.push({ chapterId: cid, expiresAt: expiry });
        }
      };

      if (e.scopeType === 'CHAPTER' && e.chapterId) {
        addChapter(e.chapterId);
      } else if (e.scopeType === 'SUBJECT' && e.subject) {
        e.subject.chapters.forEach((c) => addChapter(c.id));
      } else if (e.scopeType === 'COMPLETE' || e.scopeType === 'CONFIGURABLE') {
        // COMPLETE covers the chapters listed in completePackageItems
        for (const item of e.plan.completePackageItems) {
          if (item.chapterId) addChapter(item.chapterId);
        }
      }
      // FREE chapters are added below in the chapter fetch via isFree
    }

    // Also include free chapters (no entitlement required)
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

  if (chapterAccess.length === 0) {
    return NextResponse.json({ chapters: [] } satisfies MyTestsData);
  }

  const accessibleChapterIds = chapterAccess.map((a) => a.chapterId);
  const expiryByChapterId    = new Map(chapterAccess.map((a) => [a.chapterId, a.expiresAt]));

  // ── 2. Load chapters with full exam tree ──────────────────────────────────
  const chapters = await prisma.chapter.findMany({
    where: { id: { in: accessibleChapterIds }, isActive: true },
    orderBy: [{ subject: { class: { sortOrder: 'asc' } } }, { subject: { sortOrder: 'asc' } }, { sortOrder: 'asc' }],
    include: {
      subject: {
        select: {
          id:   true,
          name: true,
          class: { select: { name: true } },
        },
      },
      exams: {
        where:   { isActive: true },
        orderBy: { sortOrder: 'asc' },
        include: {
          questions: { select: { id: true } },  // just count
          topic:     { select: { id: true, title: true } },
          subtopic:  { select: { id: true, title: true } },
        },
      },
    },
  });

  // ── 3. Load the student's attempts for all exams in these chapters ─────────
  const allExamIds = chapters.flatMap((ch) => ch.exams.map((e) => e.id));

  const attempts = allExamIds.length > 0
    ? await prisma.examAttempt.findMany({
        where: {
          clerkUserId: userId,
          examId:      { in: allExamIds },
        },
        select: {
          id:          true,
          examId:      true,
          score:       true,
          totalMarks:  true,
          percentage:  true,
          passed:      true,
          completedAt: true,
        },
        orderBy: { completedAt: 'desc' },
      })
    : [];

  // Group attempts by examId
  const attemptsByExam = new Map<string, typeof attempts>();
  for (const a of attempts) {
    if (!attemptsByExam.has(a.examId)) attemptsByExam.set(a.examId, []);
    attemptsByExam.get(a.examId)!.push(a);
  }

  // ── 4. Assemble response ──────────────────────────────────────────────────
  const result: MyTestChapter[] = chapters.map((ch) => {
    const exams: MyTestExam[] = ch.exams.map((exam) => {
      const examAttempts = attemptsByExam.get(exam.id) ?? [];
      const sortedByPct  = [...examAttempts].sort((a, b) => b.percentage - a.percentage);
      const best         = sortedByPct[0] ?? null;

      const avgPct = examAttempts.length > 0
        ? Math.round(examAttempts.reduce((s, a) => s + a.percentage, 0) / examAttempts.length)
        : 0;

      const scope: MyTestExam['scope'] = exam.subtopicId
        ? 'subtopic'
        : exam.topicId
        ? 'topic'
        : 'chapter';

      const scopeLabel = exam.subtopic?.title ?? exam.topic?.title ?? ch.name;

      return {
        examId:        exam.id,
        examTitle:     exam.title,
        scope,
        scopeLabel,
        questionCount: exam.questions.length,
        timeLimit:     exam.timeLimit,
        passingScore:  exam.passingScore,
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

    // Chapter-level aggregates across all its exams
    const allChapterAttempts = ch.exams.flatMap((e) => attemptsByExam.get(e.id) ?? []);
    const chapterExamIds     = new Set(ch.exams.map((e) => e.id));
    const totalAttempts      = allChapterAttempts.length;
    const avgPct = totalAttempts > 0
      ? Math.round(allChapterAttempts.reduce((s, a) => s + a.percentage, 0) / totalAttempts)
      : 0;
    const bestPct = totalAttempts > 0
      ? Math.round(Math.max(...allChapterAttempts.map((a) => a.percentage)))
      : 0;
    const passRate = totalAttempts > 0
      ? Math.round((allChapterAttempts.filter((a) => a.passed).length / totalAttempts) * 100)
      : 0;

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
      examCount:        chapterExamIds.size,
      attemptCount:     totalAttempts,
      avgPct,
      bestPct,
      passRate,
      exams,
    };
  });

  return NextResponse.json({ chapters: result } satisfies MyTestsData);
}
