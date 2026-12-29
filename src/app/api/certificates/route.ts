// src/app/api/certificates/route.ts
// Student: list their own certificates.

import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';

export async function GET() {
  const { userId, error } = await requireUser();
  if (error) return error;

  const certs = await prisma.certificate.findMany({
    where: { clerkUserId: userId },
    orderBy: { issuedAt: 'desc' },
  });

  return NextResponse.json(certs);
}
