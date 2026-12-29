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
    const start = new Date(now.getTime() + 60 * 60 * 1000);
    const end   = new Date(now.getTime() + 2 * 60 * 60 * 1000);

    const result = await createMeetEvent({
      title:       'Test — Phyziks Meet',
      description: 'Test event from the booking system',
      startIso:    start.toISOString(),
      endIso:      end.toISOString(),
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err: unknown) {
    const e = err as { message?: string; response?: { data?: unknown } };
    return NextResponse.json({
      ok: false, error: e.message, googleError: e.response?.data,
    }, { status: 500 });
  }
}
