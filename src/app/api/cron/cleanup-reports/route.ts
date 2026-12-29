// src/app/api/cron/cleanup-reports/route.ts
// Deletes WeeklyProgressReport rows that have passed their expiresAt date.
// Call this from a Vercel cron job or any scheduled task.
// Protected by CRON_SECRET env var.

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function GET(req: NextRequest) {
  const secret = req.headers.get('x-cron-secret') ?? req.nextUrl.searchParams.get('secret');
  if (secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  const result = await prisma.weeklyProgressReport.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  });

  return NextResponse.json({ deleted: result.count });
}
