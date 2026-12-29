// src/app/api/admin/progress-reports/[id]/route.ts
// Admin: get, update, delete a single report.

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin } from '@/lib/auth-helpers';

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { error } = await requireAdmin();
  if (error) return error;
  const { id } = await params;
  const report = await prisma.weeklyProgressReport.findUnique({ where: { id } });
  if (!report) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return NextResponse.json(report);
}

export async function PUT(req: NextRequest, { params }: Params) {
  const { error } = await requireAdmin();
  if (error) return error;
  const { id } = await params;
  const body = await req.json();
  const { weekLabel, topicsCount, testsCount, avgScore, attendance, notes, entries } = body;

  const report = await prisma.weeklyProgressReport.update({
    where: { id },
    data: {
      ...(weekLabel    !== undefined && { weekLabel }),
      ...(topicsCount  !== undefined && { topicsCount }),
      ...(testsCount   !== undefined && { testsCount }),
      ...(avgScore     !== undefined && { avgScore }),
      ...(attendance   !== undefined && { attendance }),
      ...(notes        !== undefined && { notes }),
      ...(entries      !== undefined && { entries }),
    },
  });

  return NextResponse.json(report);
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { error } = await requireAdmin();
  if (error) return error;
  const { id } = await params;
  await prisma.weeklyProgressReport.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
