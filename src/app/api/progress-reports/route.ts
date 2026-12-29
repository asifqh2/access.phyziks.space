// src/app/api/progress-reports/route.ts
// Student: list their own non-expired progress reports.

import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';

export async function GET() {
  const { userId, error } = await requireUser();
  if (error) return error;

  const reports = await prisma.weeklyProgressReport.findMany({
    where: {
      clerkUserId: userId,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
  });

  return NextResponse.json(reports);
}
