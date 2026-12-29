export type BookingSlot = {
  id: string;
  startAt: string;
  endAt: string;
  isBooked: boolean;
};

export type StudentBooking = {
  slotId: string;
  question: string;
  createdAt: string;
  meetLink: string | null;
};

export type AdminBookingSlot = BookingSlot & {
  booking: {
    id: string;
    studentUserId: string;
    question: string;
    meetLink: string | null;
    createdAt: string;
  } | null;
};

function getBookingApiUrl(path: string) {
  const cdnUrl = process.env.NEXT_PUBLIC_CDN_URL?.replace(/\/$/, '');
  if (!cdnUrl) {
    throw new Error('Booking service URL is missing. Configure NEXT_PUBLIC_CDN_URL.');
  }
  return `${cdnUrl}/api/bookings${path}`;
}

export function isBookingApiConfigured() {
  return Boolean(process.env.NEXT_PUBLIC_CDN_URL);
}

export async function bookingRequest<T>(
  getToken: () => Promise<string | null>,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const token = await getToken();
  if (!token) throw new Error('Sign in to continue.');

  let response: Response;
  try {
    response = await fetch(getBookingApiUrl(path), {
      ...init,
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw new Error('Could not reach the booking service. Please try again.');
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('The booking service returned an invalid response.');
  }

  if (!response.ok) {
    const message = payload && typeof payload === 'object' && 'error' in payload
      ? payload.error
      : null;
    throw new Error(typeof message === 'string' ? message : 'Booking request failed.');
  }

  return payload as T;
}

export function formatBookingTime(value: string) {
  return new Intl.DateTimeFormat('en-AE', {
    timeZone: 'Asia/Dubai',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

export function parseBookingTime(value: string) {
  if (!value) return null;
  // Input is local UAE time (UTC+4); convert to UTC
  const parsed = new Date(`${value}:00+04:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
