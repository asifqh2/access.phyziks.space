// src/lib/google-calendar.ts
//
// Creates a Google Calendar event with a Meet link for a booked slot.
// Uses a service account — no user OAuth required.

import { google } from 'googleapis';

function getAuth() {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key   = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n');

  if (!email || !key) {
    throw new Error('Google Calendar credentials are not configured.');
  }

  return new google.auth.JWT({
    email,
    key,
    scopes: ['https://www.googleapis.com/auth/calendar'],
  });
}

export interface CalendarEvent {
  meetLink: string;
  eventId: string;
}

/**
 * Creates a Google Calendar event with a Google Meet conference.
 * Returns the Meet link and event ID.
 */
export async function createMeetEvent(params: {
  title: string;
  description: string;
  startIso: string;
  endIso: string;
}): Promise<CalendarEvent> {
  const calendarId = process.env.GOOGLE_CALENDAR_ID;
  if (!calendarId) throw new Error('GOOGLE_CALENDAR_ID is not set.');

  const auth     = getAuth();
  const calendar = google.calendar({ version: 'v3', auth });

  // Try with hangoutsMeet first (Workspace), fall back to eventHangout (personal)
  for (const type of ['hangoutsMeet', 'eventHangout'] as const) {
    try {
      const response = await calendar.events.insert({
        calendarId,
        conferenceDataVersion: 1,
        requestBody: {
          summary:     params.title,
          description: params.description,
          start: { dateTime: params.startIso, timeZone: 'Asia/Dubai' },
          end:   { dateTime: params.endIso,   timeZone: 'Asia/Dubai' },
          conferenceData: {
            createRequest: {
              requestId:             `phyziks-${Date.now()}-${Math.random().toString(36).slice(2)}`,
              conferenceSolutionKey: { type },
            },
          },
        },
      });

      const event    = response.data;
      const meetLink = event.conferenceData?.entryPoints?.find(e => e.entryPointType === 'video')?.uri;
      const eventId  = event.id;

      if (meetLink && eventId) return { meetLink, eventId };
    } catch {
      // try next type
    }
  }

  // Last resort: create event without conference data and return a stable meet URL
  // based on the event ID (Google sometimes generates meet.google.com/xxx-xxxx-xxx from event ID)
  const response = await calendar.events.insert({
    calendarId,
    conferenceDataVersion: 1,
    requestBody: {
      summary:     params.title,
      description: params.description,
      start: { dateTime: params.startIso, timeZone: 'Asia/Dubai' },
      end:   { dateTime: params.endIso,   timeZone: 'Asia/Dubai' },
    },
  });

  const eventId  = response.data.id;
  // Check if Google auto-attached a meet link anyway
  const autoLink = response.data.conferenceData?.entryPoints?.find(e => e.entryPointType === 'video')?.uri;

  if (!eventId) throw new Error('Google Calendar did not return an event ID.');

  return {
    meetLink: autoLink ?? `https://meet.google.com/lookup/${eventId}`,
    eventId,
  };
}

/**
 * Deletes a Google Calendar event (called when a booking is cancelled).
 */
export async function deleteMeetEvent(eventId: string): Promise<void> {
  const calendarId = process.env.GOOGLE_CALENDAR_ID;
  if (!calendarId) return;

  const auth     = getAuth();
  const calendar = google.calendar({ version: 'v3', auth });

  try {
    await calendar.events.delete({ calendarId, eventId });
  } catch {
    // Non-fatal — event may already be deleted
    console.error('[calendar] Failed to delete event:', eventId);
  }
}
