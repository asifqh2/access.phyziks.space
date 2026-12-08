import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth-helpers';
import { prisma } from '@/lib/prisma';
import { validatePromoPlanIds } from '@/lib/promos';

function normalizeCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9_-]{2,29}$/.test(code) ? code : null;
}

function validDate(value: unknown): Date | null | undefined {
  if (value === null || value === '') return null;
  if (typeof value !== 'string') return undefined;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.999Z` : value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function getErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = 'code' in error ? error.code : undefined;
  if (typeof code === 'string') return code;
  const cause = 'cause' in error ? error.cause : undefined;
  if (typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string') {
    return cause.code;
  }
  return undefined;
}

export async function GET() {
  const { error } = await requireAdmin();
  if (error) return error;

  try {
    const [promos, plans] = await prisma.$transaction([
      prisma.promoCode.findMany({
        orderBy: { createdAt: 'desc' },
        include: {
          _count: { select: { orders: true } },
          promoPlans: { select: { planId: true } },
        },
      }),
      prisma.plan.findMany({
        where: { pricePaise: { gt: 0 } },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, pricePaise: true, currency: true, isActive: true },
      }),
    ]);
    return NextResponse.json({
      promos: promos.map(({ promoPlans, ...promo }) => ({
        ...promo,
        planIds: promoPlans.map(({ planId }) => planId),
      })),
      plans,
    });
  } catch (err) {
    const code = getErrorCode(err);
    console.error('[admin/promos] Failed to load promo codes and plans:', err);
    if (code === 'P2021' || code === 'P2022' || code === '42P01' || code === '42703') {
      return NextResponse.json({ error: 'Promo-code database schema is not up to date. Apply pending migrations and restart the app.' }, { status: 500 });
    }
    return NextResponse.json({ error: 'Unable to load promo codes and plan cards. Check the server logs.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const { error } = await requireAdmin();
  if (error) return error;

  let body: {
    code?: unknown;
    discountPercent?: unknown;
    expiresAt?: unknown;
    maxRedemptions?: unknown;
    planIds?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const code = normalizeCode(body.code);
  if (!code) {
    return NextResponse.json({ error: 'Use 3–30 letters, numbers, hyphens, or underscores for the code.' }, { status: 400 });
  }
  if (!Number.isInteger(body.discountPercent) || Number(body.discountPercent) < 1 || Number(body.discountPercent) > 100) {
    return NextResponse.json({ error: 'Discount must be a whole percentage from 1 to 100.' }, { status: 400 });
  }
  const expiresAt = validDate(body.expiresAt);
  if (expiresAt === undefined) {
    return NextResponse.json({ error: 'Expiration must be a valid date.' }, { status: 400 });
  }
  const maxRedemptions = body.maxRedemptions === '' || body.maxRedemptions == null
    ? null
    : Number(body.maxRedemptions);
  if (maxRedemptions !== null && (!Number.isInteger(maxRedemptions) || maxRedemptions < 1)) {
    return NextResponse.json({ error: 'Maximum redemptions must be a positive whole number.' }, { status: 400 });
  }
  const planIds = await validatePromoPlanIds(body.planIds);
  if (!planIds) {
    return NextResponse.json({ error: 'Select at least one valid paid plan card.' }, { status: 400 });
  }

  try {
    const promo = await prisma.promoCode.create({
      data: {
        code,
        discountPercent: Number(body.discountPercent),
        expiresAt,
        maxRedemptions,
        promoPlans: {
          create: planIds.map((planId) => ({ plan: { connect: { id: planId } } })),
        },
      },
    });
    return NextResponse.json(promo, { status: 201 });
  } catch (err) {
    const code = getErrorCode(err);
    if (code === 'P2002' || code === '23505') {
      return NextResponse.json({ error: 'That promo code already exists.' }, { status: 409 });
    }
    console.error('[admin/promos] Failed to create promo code:', err);
    if (code === 'P2021' || code === 'P2022' || code === '42P01' || code === '42703') {
      return NextResponse.json({ error: 'Promo-code database schema is not up to date. Apply pending database migrations and restart the app.' }, { status: 500 });
    }
    return NextResponse.json({ error: 'Unable to create promo code. Please try again.' }, { status: 500 });
  }
}
