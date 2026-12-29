// Temporary test endpoint — remove after debugging
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';

function getAuth() {
  return new google.auth.JWT({
    email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    key:   process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    scopes: ['https://www.googleapis.com/auth/calendar'],
  });
}

export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get('secret');
  if (secret !== process.env.INTERNAL_API_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const calendarId = process.env.GOOGLE_CALENDAR_ID ?? 'asifqh2@gmail.com';
  const auth       = getAuth();
  const calendar   = google.calendar({ version: 'v3', auth });

  try {
    // First check what conference solutions this calendar supports
    const cal = await calendar.calendars.get({ calendarId });

    const now   = new Date();
    const start = new Date(now.getTime() + 60 * 60 * 1000);
    const end   = new Date(now.getTime() + 2 * 60 * 60 * 1000);

    // Try inserting with conferenceSolutionKey omitted — let Google auto-attach
    const event = await calendar.events.insert({
      calendarId,
      conferenceDataVersion: 1,
      requestBody: {
        summary:     'Test Meet Event',
        description: 'Auto-generated test',
        start: { dateTime: start.toISOString(), timeZone: 'Asia/Dubai' },
        end:   { dateTime: end.toISOString(),   timeZone: 'Asia/Dubai' },
        conferenceData: {
          createRequest: {
            requestId:             `test-${Date.now()}`,
            conferenceSolutionKey: { type: 'hangoutsMeet' },
          },
        },
      },
    });

    return NextResponse.json({
      ok:              true,
      calendarSummary: cal.data.summary,
      eventId:         event.data.id,
      conferenceData:  event.data.conferenceData,
      meetLink:        event.data.conferenceData?.entryPoints?.find(e => e.entryPointType === 'video')?.uri,
    });
  } catch (err: unknown) {
    const e = err as { message?: string; response?: { data?: unknown } };
    return NextResponse.json({
      ok:           false,
      error:        e.message,
      googleError:  e.response?.data,
      env: {
        hasCalendarId:    !!process.env.GOOGLE_CALENDAR_ID,
        hasServiceEmail:  !!process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
        hasPrivateKey:    !!process.env.GOOGLE_PRIVATE_KEY,
      },
    }, { status: 500 });
  }
}
