import { prisma } from '@/lib/prisma';

type PromoPlan = {
  id: string;
  pricePaise: number;
  currency: string;
  isActive: boolean;
};

export async function validatePromoPlanIds(value: unknown): Promise<string[] | null> {
  if (!Array.isArray(value) || value.length === 0 || !value.every((id) => typeof id === 'string')) {
    return null;
  }
  const planIds = [...new Set(value)];
  if (planIds.length !== value.length) return null;
  const matchingPlans = await prisma.plan.count({
    where: { id: { in: planIds }, pricePaise: { gt: 0 } },
  });
  return matchingPlans === planIds.length ? planIds : null;
}

export async function resolvePromoForPlan(code: string, plan: PromoPlan) {
  const promo = await prisma.promoCode.findUnique({
    where: { code: code.trim().toUpperCase() },
    include: { promoPlans: { select: { planId: true } } },
  });

  if (!promo || !promo.isActive) {
    return { error: 'This promo code is invalid or inactive.' } as const;
  }
  if (!plan.isActive || plan.pricePaise <= 0) {
    return { error: 'Promo codes can only be used with active paid plans.' } as const;
  }
  if (!promo.promoPlans.some(({ planId }) => planId === plan.id)) {
    return { error: 'This promo code is not valid for the selected plan.' } as const;
  }

  const now = new Date();
  if (promo.expiresAt && promo.expiresAt <= now) {
    return { error: 'This promo code has expired.' } as const;
  }
  if (promo.maxRedemptions !== null && promo.redemptionCount >= promo.maxRedemptions) {
    return { error: 'This promo code has reached its redemption limit.' } as const;
  }

  const discountPaise = Math.floor(plan.pricePaise * promo.discountPercent / 100);
  return {
    promo,
    discountPaise,
    finalAmountPaise: plan.pricePaise - discountPaise,
    currency: plan.currency || 'INR',
  } as const;
}
