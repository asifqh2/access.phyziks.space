// src/app/api/progress-reports/[id]/download/route.ts
// Student downloads their own report as Excel.

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';
import * as XLSX from 'xlsx';

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { userId, error } = await requireUser();
  if (error) return error;

  const { id } = await params;
  const report = await prisma.weeklyProgressReport.findUnique({ where: { id } });

  if (!report) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  if (report.clerkUserId !== userId) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  if (report.expiresAt < new Date()) return NextResponse.json({ error: 'This report has expired.' }, { status: 410 });

  type ExtraEntry = { label: string; value: string };
  const rows: (string | number | null)[][] = [
    ['Phyziks.Space — Weekly Progress Report'],
    [],
    ['Week',          report.weekLabel],
    ['Generated on',  new Date().toLocaleString('en-AE', { timeZone: 'Asia/Dubai' })],
    [],
    ['Metric',        'Value'],
    ['Topics covered this week', report.topicsCount],
    ['Tests taken',   report.testsCount],
    ['Average score', report.avgScore !== null ? `${report.avgScore.toFixed(1)}%` : '—'],
    ['Live sessions attended', report.attendance],
    ['Notes',         report.notes ?? '—'],
  ];

  const extras = report.entries as ExtraEntry[] | null;
  if (Array.isArray(extras)) {
    rows.push([]);
    rows.push(['Additional', '']);
    for (const e of extras) rows.push([e.label, e.value]);
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 32 }, { wch: 48 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Progress Report');
  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  const filename = `progress-${report.weekLabel.replace(/[^a-z0-9]/gi, '-').toLowerCase()}.xlsx`;

  return new NextResponse(buffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}
