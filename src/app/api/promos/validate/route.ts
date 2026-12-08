import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { resolvePromoForPlan } from '@/lib/promos';

export async function POST(request: Request) {
  let body: { code?: unknown; planId?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  if (typeof body.code !== 'string' || typeof body.planId !== 'string') {
    return NextResponse.json({ error: 'Promo code and plan are required.' }, { status: 400 });
  }

  const plan = await prisma.plan.findUnique({
    where: { id: body.planId },
    select: { id: true, pricePaise: true, currency: true, isActive: true },
  });
  if (!plan) return NextResponse.json({ error: 'Plan not found.' }, { status: 404 });

  const result = await resolvePromoForPlan(body.code, plan);
  if ('error' in result) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json({
    code: result.promo.code,
    discountPercent: result.promo.discountPercent,
    discountPaise: result.discountPaise,
    finalAmountPaise: result.finalAmountPaise,
    currency: result.currency,
  });
}
