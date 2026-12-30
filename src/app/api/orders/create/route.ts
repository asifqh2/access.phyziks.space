// src/app/api/orders/create/route.ts
//
// Creates a pending Razorpay order or completes a 100%-discounted promo order.
//
// Security guarantees:
//   - User identity comes from Clerk server-side auth(), never from the request body.
//   - Price comes from the Plan row in the database, never from the client.
//   - Scope (chapterId / subjectId / chapterIds) is validated against the plan's scopeType.
//
// Response shape (Razorpay):
//   { gateway:'razorpay', razorpayOrderId, amount, currency, keyId }
// Response shape (fully discounted promo):
//   { gateway:'free', ok:true, redirectTo }
//
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getRazorpayClient, getRazorpayKeyId } from '@/lib/razorpay';
import { requireUser } from '@/lib/auth-helpers';
import { createEntitlementsForOrder } from '@/lib/entitlement';
import { resolvePromoForPlan } from '@/lib/promos';
import { Prisma } from '../../../../../generated/prisma/client';
import type { CreateOrderRequest } from '@/types/lms';
import { randomUUID } from 'node:crypto';

class PromoRedemptionError extends Error {}

export async function POST(request: Request) {
  try {
    return await handleCreateOrder(request);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[orders/create] Unhandled error:', msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

async function handleCreateOrder(request: Request) {
  // ── 1. Authenticate ────────────────────────────────────────────────────────
  const { userId, error: authError } = await requireUser();
  if (authError) return authError;
  if (!userId) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  const authenticatedUserId = userId;

  // ── 2. Parse and validate request body ────────────────────────────────────
  let body: CreateOrderRequest;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const { planId, chapterId, subjectId, subjectIds, chapterIds, classId, gateway = 'razorpay', promoCode } = body;

  if (!planId || typeof planId !== 'string') {
    return NextResponse.json({ error: 'planId is required.' }, { status: 400 });
  }
  if (gateway !== 'razorpay') {
    return NextResponse.json({ error: 'Cashfree is disabled. Please use Razorpay.' }, { status: 400 });
  }

  // ── 3. Load plan from DB ───────────────────────────────────────────────────
  const plan = await prisma.plan.findUnique({ where: { id: planId } });
  if (!plan) {
    return NextResponse.json({ error: 'Plan not found.' }, { status: 404 });
  }
  const activePlan = plan;
  if (!plan.isActive) {
    return NextResponse.json({ error: 'This plan is not currently available.' }, { status: 400 });
  }

  let promoId: string | null = null;
  let normalizedPromoCode: string | null = null;
  let discountPaise = 0;
  let payablePaise = plan.pricePaise;

  if (promoCode) {
    if (typeof promoCode !== 'string') {
      return NextResponse.json({ error: 'Invalid promo code.' }, { status: 400 });
    }
    const promoResult = await resolvePromoForPlan(promoCode, plan);
    if ('error' in promoResult) {
      return NextResponse.json({ error: promoResult.error }, { status: 400 });
    }
    promoId = promoResult.promo.id;
    normalizedPromoCode = promoResult.promo.code;
    discountPaise = promoResult.discountPaise;
    payablePaise = promoResult.finalAmountPaise;
  }

  // ── 4. Validate scope matches plan type ────────────────────────────────────
  let resolvedChapterId: string | null = null;
  let resolvedSubjectId: string | null = null;
  let resolvedClassId:   string | null = null;
  let orderMetadata:     Prisma.InputJsonValue | typeof Prisma.JsonNull = Prisma.JsonNull;

  if (plan.scopeType === 'CHAPTER') {
    if (!chapterId || typeof chapterId !== 'string') {
      return NextResponse.json({ error: 'chapterId is required for a chapter plan.' }, { status: 400 });
    }
    const chapter = await prisma.chapter.findUnique({
      where: { id: chapterId },
      include: { subject: { include: { class: true } } },
    });
    if (!chapter || !chapter.isActive || !chapter.subject.isActive) {
      return NextResponse.json({ error: 'Chapter not found.' }, { status: 404 });
    }
    resolvedChapterId = chapter.id;
    resolvedSubjectId = chapter.subjectId;
    resolvedClassId   = chapter.subject.classId;

  } else if (plan.scopeType === 'SUBJECT') {
    if (!subjectId || typeof subjectId !== 'string') {
      return NextResponse.json({ error: 'subjectId is required for a subject plan.' }, { status: 400 });
    }
    const subject = await prisma.subject.findUnique({ where: { id: subjectId }, include: { class: true } });
    if (!subject || !subject.isActive) {
      return NextResponse.json({ error: 'Subject not found.' }, { status: 404 });
    }
    resolvedSubjectId = subject.id;
    resolvedClassId   = subject.classId;

  } else if (plan.scopeType === 'CHAPTER_COMBO') {
    const planMeta      = plan.metadata as Record<string, unknown> | null;
    const requiredCount = typeof planMeta?.chapterCount === 'number' ? planMeta.chapterCount : 5;

    if (!subjectId || typeof subjectId !== 'string') {
      return NextResponse.json({ error: 'subjectId is required for a chapter combo plan.' }, { status: 400 });
    }
    if (!Array.isArray(chapterIds) || chapterIds.length !== requiredCount) {
      return NextResponse.json({ error: `Exactly ${requiredCount} chapterIds are required for this plan.` }, { status: 400 });
    }

    const subject = await prisma.subject.findUnique({ where: { id: subjectId }, include: { class: true } });
    if (!subject || !subject.isActive) {
      return NextResponse.json({ error: 'Subject not found.' }, { status: 404 });
    }

    const chapters = await prisma.chapter.findMany({
      where: { id: { in: chapterIds }, subjectId, isActive: true },
      select: { id: true },
    });
    if (chapters.length !== requiredCount) {
      return NextResponse.json({ error: 'One or more selected chapters are invalid or do not belong to the chosen subject.' }, { status: 400 });
    }

    resolvedSubjectId = subject.id;
    resolvedClassId   = subject.classId;
    orderMetadata     = { chapterIds } as Prisma.InputJsonValue;
  } else if (plan.scopeType === 'CONFIGURABLE') {
    const planMeta = plan.metadata as Record<string, unknown> | null;
    const requiredCount = typeof planMeta?.subjectCount === 'number'
      ? planMeta.subjectCount
      : 2;

    if (!Array.isArray(subjectIds) || subjectIds.length !== requiredCount) {
      return NextResponse.json(
        { error: `Exactly ${requiredCount} subjectIds are required for this plan.` },
        { status: 400 },
      );
    }

    const uniqueSubjectIds = [...new Set(subjectIds)];
    if (uniqueSubjectIds.length !== requiredCount) {
      return NextResponse.json({ error: 'Selected subjects must be unique.' }, { status: 400 });
    }

    const subjects = await prisma.subject.findMany({
      where: {
        id: { in: uniqueSubjectIds },
        isActive: true,
      },
      select: { id: true, classId: true },
    });
    if (subjects.length !== requiredCount) {
      return NextResponse.json({ error: 'One or more selected subjects are hidden or invalid.' }, { status: 404 });
    }

    resolvedClassId = subjects[0].classId;
    orderMetadata = { subjectIds: uniqueSubjectIds } as Prisma.InputJsonValue;
  }

  if (plan.scopeType === 'COMPLETE') {
    if (!classId || typeof classId !== 'string') {
      return NextResponse.json({ error: 'classId is required for the Complete Class Package.' }, { status: 400 });
    }
    const lmsClass = await prisma.lmsClass.findUnique({ where: { id: classId } });
    if (!lmsClass || !lmsClass.isActive) {
      return NextResponse.json({ error: 'Class not found.' }, { status: 404 });
    }
    resolvedClassId = lmsClass.id;
  }

  const receipt = `rcpt_${Date.now()}_${userId.slice(-6)}`;

  const orderData = {
    clerkUserId:      authenticatedUserId,
    planId:           activePlan.id,
    classId:          resolvedClassId,
    subjectId:        resolvedSubjectId,
    chapterId:        resolvedChapterId,
    metadata:         orderMetadata,
    amountPaise:      payablePaise,
    discountPaise,
    promoCodeId:      promoId,
    promoCode:        normalizedPromoCode,
    currency:         activePlan.currency || 'INR',
    webhookProcessed: false,
  };

  async function persistOrder(gatewayOrderId: string, status: 'PENDING' | 'SUCCESS') {
    // With promo — atomically reserve the promo slot using optimistic concurrency
    // (no interactive transaction — avoids P2028 timeout on serverless cold starts)
    if (promoId) {
      const currentPromo = await prisma.promoCode.findUnique({
        where: { id: promoId },
        include: { promoPlans: { where: { planId: activePlan.id }, select: { planId: true } } },
      });
      if (!currentPromo || !currentPromo.isActive ||
        (currentPromo.expiresAt && currentPromo.expiresAt <= new Date()) ||
        (currentPromo.maxRedemptions !== null && currentPromo.redemptionCount >= currentPromo.maxRedemptions) ||
        currentPromo.promoPlans.length === 0) {
        throw new PromoRedemptionError('This promo code is no longer available.');
      }

      // Optimistic update — only succeeds if redemptionCount hasn't changed
      const reserved = await prisma.promoCode.updateMany({
        where: {
          id: promoId,
          isActive: true,
          redemptionCount: currentPromo.redemptionCount, // optimistic lock
        },
        data: { redemptionCount: { increment: 1 } },
      });
      if (reserved.count !== 1) {
        throw new PromoRedemptionError('This promo code was just used. Please try again.');
      }
    }

    // Create the order (plain insert, no transaction)
    return prisma.order.create({
      data: { ...orderData, status, webhookProcessed: status === 'SUCCESS', gatewayOrderId },
    });
  }

  if (promoId && payablePaise === 0) {
    const freeOrderId = `promo_${Date.now()}_${randomUUID()}`;
    let freeOrder: Awaited<ReturnType<typeof persistOrder>>;
    try {
      freeOrder = await persistOrder(freeOrderId, 'SUCCESS');
    } catch (err) {
      if (err instanceof PromoRedemptionError) {
        return NextResponse.json({ error: err.message }, { status: 409 });
      }
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[orders/create] Failed to create free promo order:', msg);
      return NextResponse.json({ error: `Order creation failed: ${msg}` }, { status: 500 });
    }

    try {
      await createEntitlementsForOrder(freeOrder.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[orders/create] Failed to create entitlements for free promo:', msg);
      return NextResponse.json({ error: `Access activation failed: ${msg}` }, { status: 500 });
    }

    return NextResponse.json({
      gateway: 'free',
      ok: true,
      redirectTo: '/dashboard?payment=success',
      amount: 0,
      currency: plan.currency || 'INR',
      discountPaise,
      promoCode: normalizedPromoCode,
    });
  }

  // ── 5a. Razorpay path ──────────────────────────────────────────────────────
  if (gateway === 'razorpay') {
    let rzpOrder: { id: string; amount: number | string; currency: string };
    try {
      rzpOrder = await getRazorpayClient().orders.create({
        amount:   payablePaise,
        currency: plan.currency || 'INR',
        receipt,
        notes: {
          planId,
          ...(normalizedPromoCode ? { promoCode: normalizedPromoCode } : {}),
          ...(resolvedClassId   ? { classId:   resolvedClassId   } : {}),
          ...(resolvedSubjectId ? { subjectId: resolvedSubjectId } : {}),
          ...(resolvedChapterId ? { chapterId: resolvedChapterId } : {}),
        },
      });
    } catch (err) {
      console.error('[orders/create] Razorpay order creation failed:', err);
      return NextResponse.json({ error: 'Unable to create payment order. Please try again.' }, { status: 502 });
    }

    try {
      await persistOrder(rzpOrder.id, 'PENDING');
    } catch (err) {
      if (err instanceof PromoRedemptionError) {
        return NextResponse.json({ error: err.message }, { status: 409 });
      }
      throw err;
    }

    return NextResponse.json({
      gateway:         'razorpay',
      razorpayOrderId: rzpOrder.id,
      amount:          rzpOrder.amount,
      currency:        rzpOrder.currency,
      keyId:           getRazorpayKeyId(),
      discountPaise,
      promoCode:       normalizedPromoCode,
    });
  }

  return NextResponse.json({ error: 'Cashfree is disabled.' }, { status: 400 });
}
