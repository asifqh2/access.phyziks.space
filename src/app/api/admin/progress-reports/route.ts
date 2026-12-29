// src/app/api/admin/progress-reports/route.ts
// Admin: list all reports, create a new report for a student.

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin } from '@/lib/auth-helpers';

function sixMonthsFromNow() {
  const d = new Date();
  d.setMonth(d.getMonth() + 6);
  return d;
}

// GET /api/admin/progress-reports?studentId=xxx
export async function GET(req: NextRequest) {
  const { error } = await requireAdmin();
  if (error) return error;

  const studentId = req.nextUrl.searchParams.get('studentId') ?? undefined;

  const reports = await prisma.weeklyProgressReport.findMany({
    where: { ...(studentId ? { clerkUserId: studentId } : {}) },
    orderBy: { createdAt: 'desc' },
  });

  return NextResponse.json(reports);
}

// POST /api/admin/progress-reports
export async function POST(req: NextRequest) {
  const { error } = await requireAdmin();
  if (error) return error;

  const body = await req.json();
  const { clerkUserId, weekLabel, topicsCount, testsCount, avgScore, attendance, notes, entries } = body;

  if (!clerkUserId || !weekLabel) {
    return NextResponse.json({ error: 'clerkUserId and weekLabel are required.' }, { status: 400 });
  }

  const report = await prisma.weeklyProgressReport.create({
    data: {
      clerkUserId,
      weekLabel,
      topicsCount:  topicsCount  ?? 0,
      testsCount:   testsCount   ?? 0,
      avgScore:     avgScore     ?? null,
      attendance:   attendance   ?? 0,
      notes:        notes        ?? null,
      entries:      entries      ?? null,
      expiresAt:    sixMonthsFromNow(),
    },
  });

  return NextResponse.json(report, { status: 201 });
}
