// src/app/api/admin/certificates/route.ts
// Admin: list all certificates, generate a new one for a student.

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin } from '@/lib/auth-helpers';

// GET /api/admin/certificates?studentId=xxx
export async function GET(req: NextRequest) {
  const { error } = await requireAdmin();
  if (error) return error;

  const studentId = req.nextUrl.searchParams.get('studentId') ?? undefined;

  const certs = await prisma.certificate.findMany({
    where: { ...(studentId ? { clerkUserId: studentId } : {}) },
    orderBy: { issuedAt: 'desc' },
  });

  return NextResponse.json(certs);
}

// POST /api/admin/certificates
export async function POST(req: NextRequest) {
  const { error } = await requireAdmin();
  if (error) return error;

  const body = await req.json();
  const { clerkUserId, studentName, courseTitle, notes } = body;

  if (!clerkUserId || !studentName || !courseTitle) {
    return NextResponse.json(
      { error: 'clerkUserId, studentName and courseTitle are required.' },
      { status: 400 },
    );
  }

  const cert = await prisma.certificate.create({
    data: { clerkUserId, studentName, courseTitle, notes: notes ?? null },
  });

  return NextResponse.json(cert, { status: 201 });
}
