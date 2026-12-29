// src/app/api/internal/create-meet/route.ts
//
// Called by the Cloudflare Worker after a booking is confirmed.
// Creates a Google Calendar event with a Meet link, then stores
// the link back on the Booking row via a direct DB update.
//
// Protected by INTERNAL_API_SECRET so only the Worker can call it.

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { createMeetEvent } from '@/lib/google-calendar';

export async function POST(req: NextRequest) {
  // Verify the shared secret
  const secret = req.headers.get('x-internal-secret');
  if (!secret || secret !== process.env.INTERNAL_API_SECRET) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  const { bookingId, slotId, studentUserId, question, startIso, endIso } = await req.json();

  if (!bookingId || !startIso || !endIso) {
    return NextResponse.json({ error: 'Missing required fields.' }, { status: 400 });
  }

  try {
    const { meetLink, eventId } = await createMeetEvent({
      title:       'Phyziks.Space — Live Doubt Session',
      description: `Student question: ${question ?? '(not provided)'}`,
      startIso,
      endIso,
    });

    // Store on the Booking row
    await prisma.booking.update({
      where: { id: bookingId },
      data:  { meetLink, calEventId: eventId },
    });

    return NextResponse.json({ meetLink, eventId });
  } catch (err) {
    console.error('[create-meet] Failed:', err);
    // Non-fatal — booking is still valid, just without a Meet link
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Calendar API failed.' },
      { status: 500 },
    );
  }
}
