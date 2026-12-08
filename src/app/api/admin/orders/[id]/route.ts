import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth-helpers';
import { createEntitlementsForOrder } from '@/lib/entitlement';
import { prisma } from '@/lib/prisma';

const ORDER_STATUSES = ['PENDING', 'SUCCESS', 'FAILED', 'REFUNDED', 'CANCELLED'] as const;
type OrderStatus = (typeof ORDER_STATUSES)[number];

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { error } = await requireAdmin();
  if (error) return error;

  const { id } = await params;
  let body: { status?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  if (typeof body.status !== 'string' || !ORDER_STATUSES.includes(body.status as OrderStatus)) {
    return NextResponse.json({ error: 'A valid order status is required.' }, { status: 400 });
  }

  const status = body.status as OrderStatus;
  const order = await prisma.order.findUnique({
    where: { id },
    select: { id: true, status: true },
  });
  if (!order) return NextResponse.json({ error: 'Order not found.' }, { status: 404 });

  if (order.status === 'SUCCESS' && status !== 'SUCCESS') {
    await prisma.$transaction([
      prisma.order.update({
        where: { id },
        data: { status, webhookProcessed: true },
      }),
      prisma.entitlement.updateMany({
        where: { orderId: id, status: 'ACTIVE' },
        data: { status: 'REVOKED' },
      }),
    ]);
  } else {
    await prisma.order.update({
      where: { id },
      data: {
        status,
        ...(status === 'SUCCESS' && { webhookProcessed: true }),
      },
    });

    if (status === 'SUCCESS') {
      try {
        const existingEntitlements = await prisma.entitlement.findMany({
          where: { orderId: id },
          select: { id: true },
        });

        if (existingEntitlements.length > 0 && order.status !== 'SUCCESS') {
          const now = new Date();
          const expiresAt = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
          await prisma.entitlement.updateMany({
            where: { orderId: id },
            data: { status: 'ACTIVE', startsAt: now, expiresAt, isPermanent: false },
          });
        } else if (existingEntitlements.length === 0) {
          await createEntitlementsForOrder(id);
        }
      } catch (err) {
        console.error(`[admin/orders] Failed to provision entitlements for order ${id}:`, err);
        return NextResponse.json(
          { error: 'Order status was updated, but entitlements could not be provisioned. Please retry or contact support.' },
          { status: 500 },
        );
      }
    }
  }

  return NextResponse.json({ message: 'Order updated.' });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { error } = await requireAdmin();
  if (error) return error;

  const { id } = await params;
  const order = await prisma.order.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!order) return NextResponse.json({ error: 'Order not found.' }, { status: 404 });

  await prisma.$transaction([
    prisma.entitlement.updateMany({
      where: { orderId: id, status: 'ACTIVE' },
      data: { status: 'REVOKED' },
    }),
    prisma.order.delete({ where: { id } }),
  ]);

  return NextResponse.json({ message: 'Order deleted and linked entitlements revoked.' });
}
