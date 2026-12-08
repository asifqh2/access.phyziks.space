import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth-helpers';
import { prisma } from '@/lib/prisma';
import { validatePromoPlanIds } from '@/lib/promos';

function normalizeCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9_-]{2,29}$/.test(code) ? code : null;
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { error } = await requireAdmin();
  if (error) return error;

  const { id } = await params;
  const current = await prisma.promoCode.findUnique({ where: { id } });
  if (!current) return NextResponse.json({ error: 'Promo code not found.' }, { status: 404 });

  let body: {
    code?: unknown;
    discountPercent?: unknown;
    expiresAt?: unknown;
    maxRedemptions?: unknown;
    isActive?: unknown;
    planIds?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const data: {
    code?: string;
    discountPercent?: number;
    expiresAt?: Date | null;
    maxRedemptions?: number | null;
    isActive?: boolean;
  } = {};
  let planIds: string[] | undefined;

  if ('code' in body) {
    const code = normalizeCode(body.code);
    if (!code) return NextResponse.json({ error: 'Invalid promo code format.' }, { status: 400 });
    data.code = code;
  }
  if ('discountPercent' in body) {
    if (!Number.isInteger(body.discountPercent) || Number(body.discountPercent) < 1 || Number(body.discountPercent) > 100) {
      return NextResponse.json({ error: 'Discount must be a whole percentage from 1 to 100.' }, { status: 400 });
    }
    data.discountPercent = Number(body.discountPercent);
  }
  if ('expiresAt' in body) {
    if (body.expiresAt === null || body.expiresAt === '') {
      data.expiresAt = null;
    } else if (typeof body.expiresAt === 'string' && !Number.isNaN(new Date(body.expiresAt).getTime())) {
      data.expiresAt = new Date(/^\d{4}-\d{2}-\d{2}$/.test(body.expiresAt)
        ? `${body.expiresAt}T23:59:59.999Z`
        : body.expiresAt);
    } else {
      return NextResponse.json({ error: 'Expiration must be a valid date.' }, { status: 400 });
    }
  }
  if ('maxRedemptions' in body) {
    if (body.maxRedemptions === null || body.maxRedemptions === '') {
      data.maxRedemptions = null;
    } else if (Number.isInteger(body.maxRedemptions) && Number(body.maxRedemptions) >= current.redemptionCount && Number(body.maxRedemptions) > 0) {
      data.maxRedemptions = Number(body.maxRedemptions);
    } else {
      return NextResponse.json({ error: 'Maximum redemptions must be at least the number already redeemed.' }, { status: 400 });
    }
  }
  if ('isActive' in body) {
    if (typeof body.isActive !== 'boolean') return NextResponse.json({ error: 'isActive must be a boolean.' }, { status: 400 });
    data.isActive = body.isActive;
  }
  if ('planIds' in body) {
    const validatedPlanIds = await validatePromoPlanIds(body.planIds);
    if (!validatedPlanIds) {
      return NextResponse.json({ error: 'Select at least one valid paid plan card.' }, { status: 400 });
    }
    planIds = validatedPlanIds;
  }

  try {
    const promo = await prisma.promoCode.update({
      where: { id },
      data: {
        ...data,
        ...(planIds ? {
          promoPlans: {
            deleteMany: {},
            create: planIds.map((planId) => ({ plan: { connect: { id: planId } } })),
          },
        } : {}),
      },
    });
    return NextResponse.json(promo);
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'P2002') {
      return NextResponse.json({ error: 'That promo code already exists.' }, { status: 409 });
    }
    throw err;
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { error } = await requireAdmin();
  if (error) return error;

  const { id } = await params;
  const promo = await prisma.promoCode.findUnique({ where: { id } });
  if (!promo) return NextResponse.json({ error: 'Promo code not found.' }, { status: 404 });

  await prisma.promoCode.delete({ where: { id } });
  return NextResponse.json({ message: 'Promo code deleted.' });
}
