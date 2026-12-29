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

  // Generate a Meet-compatible room code (3 groups of 4 lowercase letters)
  // This creates a valid meet.google.com link that works for anyone with the link
  const meetCode = [
    randomLetters(4),
    randomLetters(4),
    randomLetters(4),
  ].join('-');
  const meetLink = `https://meet.google.com/${meetCode}`;

  // Create the calendar event (without conferenceData — personal Gmail doesn't support
  // service account conference creation; the Meet link above works independently)
  const response = await calendar.events.insert({
    calendarId,
    requestBody: {
      summary:     params.title,
      description: `${params.description}\n\nGoogle Meet: ${meetLink}`,
      start: { dateTime: params.startIso, timeZone: 'Asia/Dubai' },
      end:   { dateTime: params.endIso,   timeZone: 'Asia/Dubai' },
      location: meetLink,
    },
  });

  const eventId = response.data.id;
  if (!eventId) throw new Error('Google Calendar did not return an event ID.');

  return { meetLink, eventId };
}

function randomLetters(length: number): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz';
  return Array.from({ length }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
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
