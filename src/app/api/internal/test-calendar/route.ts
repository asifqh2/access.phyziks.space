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
    const e = err as { message?: string; response?: { data?: unknown }; cause?: unknown };
    return NextResponse.json({
      ok: false,
      error: e.message,
      googleError: e.response?.data,
      env: {
        hasOAuthClientId:     !!process.env.GOOGLE_OAUTH_CLIENT_ID,
        hasOAuthClientSecret: !!process.env.GOOGLE_OAUTH_CLIENT_SECRET,
        hasOAuthRefreshToken: !!process.env.GOOGLE_OAUTH_REFRESH_TOKEN,
        hasCalendarId:        !!process.env.GOOGLE_CALENDAR_ID,
      },
    }, { status: 500 });
  }
}
