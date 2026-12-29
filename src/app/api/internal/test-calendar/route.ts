// Temporary test endpoint — remove after debugging
import { NextRequest, NextResponse } from 'next/server';
import { createMeetEvent } from '@/lib/google-calendar';

export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get('secret');
  if (secret !== process.env.INTERNAL_API_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const now   = new Date();
    const start = new Date(now.getTime() + 60 * 60 * 1000); // 1 hour from now
    const end   = new Date(now.getTime() + 2 * 60 * 60 * 1000); // 2 hours from now

    const result = await createMeetEvent({
      title:       'Test — Phyziks Meet',
      description: 'Test event from the booking system',
      startIso:    start.toISOString(),
      endIso:      end.toISOString(),
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json({
      ok:    false,
      error: err instanceof Error ? err.message : String(err),
    }, { status: 500 });
  }
}
