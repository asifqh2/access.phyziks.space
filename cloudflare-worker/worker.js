/**
 * Cloudflare Worker — phyziks.space HLS Video Proxy
 * ==
 *
 * Architecture:
 *   Student browser  →  cdn.phyziks.space/videos/*  →  this Worker
 *   Worker validates ?token=<jwt>  →  fetches from Backblaze B2 (private bucket)
 *   →  streams HLS master playlist, sub-playlists, and .ts segments back
 *   Signed-in browser → cdn.phyziks.space/api/bookings/* → Clerk-verified API
 *   → existing PostgreSQL database through Cloudflare Hyperdrive
 *
 * ABR structure expected in B2:
 *   videos/<chapterId>/master.m3u8
 *   videos/<chapterId>/stream_0/index.m3u8   (1080p)
 *   videos/<chapterId>/stream_0/seg000.ts
 *   videos/<chapterId>/stream_1/index.m3u8   (720p)
 *   ...
 *
 * Cloudflare Worker vars (wrangler.toml [vars]):
 *   TOKEN_SECRET   — shared with Next.js VIDEO_TOKEN_SECRET
 *   B2_APP_KEY_ID  — Backblaze application key ID
 *   B2_APP_KEY     — Backblaze application key secret
 *   B2_ENDPOINT    — https://s3.<region>.backblazeb2.com
 *   B2_BUCKET_NAME — your private B2 bucket name
 *   ALLOWED_ORIGIN — https://phyziks.space
 * ==
 */
import { verifyToken as verifyClerkToken } from '@clerk/backend';
import { Client } from 'pg';

// ─────────────────────────────────────────────────────────────────────────────
// B2 auth token cache — shared across requests within the same Worker instance.
// b2_authorize_account is called at most once every 23 hours instead of
// once per segment request.
// ─────────────────────────────────────────────────────────────────────────────
let b2AuthCache = {
  token:       /** @type {string|null} */ (null),
  downloadUrl: /** @type {string|null} */ (null),
  expiresAt:   0,   // Unix ms — refresh 1 hour before real expiry
};

async function getB2Auth(keyId, appKey) {
  const now = Date.now();
  if (b2AuthCache.token && b2AuthCache.expiresAt > now) {
    return { token: b2AuthCache.token, downloadUrl: b2AuthCache.downloadUrl };
  }

  const authString = btoa(`${keyId}:${appKey}`);
  const res = await fetch('https://api.backblazeb2.com/b2api/v3/b2_authorize_account', {
    headers: { Authorization: `Basic ${authString}` },
  });

  if (!res.ok) {
    const t = await res.text();
    throw new Error(`B2 authorize failed ${res.status}: ${t.slice(0, 200)}`);
  }

  const data     = await res.json();
  const dlUrl    = data.apiInfo?.storageApi?.downloadUrl;
  const authTok  = data.authorizationToken;

  if (!dlUrl || !authTok) throw new Error('B2 authorize: missing downloadUrl or token');

  // B2 auth tokens are valid for 24 hours; refresh after 23 hours
  b2AuthCache = {
    token:       authTok,
    downloadUrl: dlUrl,
    expiresAt:   now + 23 * 60 * 60 * 1000,
  };

  return { token: authTok, downloadUrl: dlUrl };
}

export default {
  async fetch(request, env, ctx) {
    const configuredOrigin = env.ALLOWED_ORIGIN ?? 'https://phyziks.space';
    const requestOrigin = request.headers.get('Origin');
    const allowedOrigins = new Set([
      configuredOrigin,
      'https://phyziks.space',
      'https://www.phyziks.space',
      'https://cbse.phyziks.space',
      'http://localhost:3000',
    ]);
    const allowedOrigin = requestOrigin && allowedOrigins.has(requestOrigin)
      ? requestOrigin
      : configuredOrigin;

    const url = new URL(request.url);

    // ── CORS pre-flight ──────────────────────────────────────────────────────
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(allowedOrigin) });
    }

    if (url.pathname === '/api/bookings' || url.pathname.startsWith('/api/bookings/')) {
      return handleBookingRequest(request, env, ctx, url, allowedOrigin, allowedOrigins);
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return errorResponse(405, 'Method Not Allowed', allowedOrigin);
    }

    // ── 1. Extract token ─────────────────────────────────────────────────────
    const token = url.searchParams.get('token');
    if (!token) return errorResponse(401, 'Missing token.', allowedOrigin);

    // ── 2. Validate token ────────────────────────────────────────────────────
    let payload;
    try {
      payload = await verifyToken(token, env.TOKEN_SECRET);
    } catch (err) {
      return errorResponse(403, err.message ?? 'Invalid token.', allowedOrigin);
    }

    // ── 3. Validate path structure ───────────────────────────────────────────
    // Expected: /videos/<chapterId>/...anything...
    const pathParts = url.pathname.split('/').filter(Boolean);
    // pathParts[0] = 'videos', pathParts[1] = chapterId
    if (pathParts.length < 2 || pathParts[0] !== 'videos') {
      return errorResponse(400, 'Invalid path.', allowedOrigin);
    }
    if (pathParts[1] !== payload.chapterId) {
      return errorResponse(403, 'Token does not match requested resource.', allowedOrigin);
    }

    // ── 4. Build B2 object key from path ─────────────────────────────────────
    // Strip leading slash — the full path IS the B2 key
    // e.g. /videos/clxyz123/stream_0/seg000.ts → videos/clxyz123/stream_0/seg000.ts
    const b2Key = pathParts.join('/');

    // ── 5. Fetch from B2 using AWS SigV4 ─────────────────────────────────────
    const b2Bucket    = env.B2_BUCKET_NAME ?? '';

    let b2Response;
    try {
      b2Response = await fetchFromB2({
        keyId:     env.B2_APP_KEY_ID,
        appKey:    env.B2_APP_KEY,
        bucket:    b2Bucket,
        objectKey: b2Key,
      });
    } catch (err) {
      console.error('[worker] B2 fetch error:', err?.message ?? err);
      return errorResponse(502, 'Failed to reach video storage.', allowedOrigin);
    }

    if (b2Response.status === 404) {
      return errorResponse(404, 'Video segment not found.', allowedOrigin);
    }
    if (!b2Response.ok) {
      const b2Body = await b2Response.text();
      console.error('[worker] B2 error', b2Response.status, b2Key, b2Body.slice(0, 500));
      return errorResponse(502, `B2:${b2Response.status} ${b2Body.slice(0,200)}`, allowedOrigin);
    }

    // ── 6. HLS manifest — rewrite URIs to route through this Worker ──────────
    const contentType = b2Response.headers.get('content-type') ?? '';
    const isManifest  = url.pathname.endsWith('.m3u8') || contentType.includes('mpegurl');

    if (isManifest) {
      const body      = await b2Response.text();
      const rewritten = rewriteManifest(body, token, url);
      return new Response(rewritten, {
        status: 200,
        headers: {
          'Content-Type':  'application/vnd.apple.mpegurl',
          'Cache-Control': 'no-store',
          ...corsHeaders(allowedOrigin),
        },
      });
    }

    // ── 7. Segment / binary file — stream directly ───────────────────────────
    const respHeaders = new Headers({
      'Content-Type':  contentType || 'video/mp2t',
      'Cache-Control': 'private, max-age=900',
      ...corsHeaders(allowedOrigin),
    });
    const cl = b2Response.headers.get('content-length');
    if (cl) respHeaders.set('Content-Length', cl);

    return new Response(b2Response.body, { status: 200, headers: respHeaders });
  },
};

class BookingApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Cleanup — delete slots (and their bookings) older than start of today (UAE).
// Runs as a fire-and-forget on every booking API request so no cron is needed.
// Booking rows must be deleted first because of the Restrict foreign key.
// "Current week + next 3 weeks" = keep anything from start of today onwards.
// ─────────────────────────────────────────────────────────────────────────────
async function cleanupOldSlots(db) {
  try {
    // Start of today in UAE (UTC+4): subtract 4 h from midnight UTC of today,
    // then floor to the start of that UAE day.
    // Simpler: any slot whose endAt is before NOW() - 0 is in the past.
    // We delete anything where endAt < start of today UAE = DATE_TRUNC('day', NOW() AT TIME ZONE 'Asia/Dubai') AT TIME ZONE 'Asia/Dubai'
    const cutoff = `DATE_TRUNC('day', NOW() AT TIME ZONE 'Asia/Dubai') AT TIME ZONE 'Asia/Dubai'`;

    // Delete child Booking rows first (Restrict FK)
    await db.query(`
      DELETE FROM "Booking"
      WHERE "slotId" IN (
        SELECT "id" FROM "BookingSlot" WHERE "startAt" < ${cutoff}
      )
    `);
    // Then delete the orphaned slots
    await db.query(`
      DELETE FROM "BookingSlot" WHERE "startAt" < ${cutoff}
    `);
  } catch (err) {
    // Non-fatal — log but don't fail the main request
    console.error('[worker] cleanup error:', err?.message ?? err);
  }
}

async function handleBookingRequest(request, env, ctx, url, allowedOrigin, allowedOrigins) {
  const path = url.pathname.replace(/\/+$/, '');
  const methods = {
    '/api/bookings/slots': ['GET', 'POST'],
    '/api/bookings/book': ['POST'],
    '/api/bookings/admin': ['GET'],
  };
  const methodAllowed = methods[path]?.includes(request.method) ||
    (request.method === 'DELETE' && /^\/api\/bookings\/slots\/[^/]+$/.test(path));
  if (!methodAllowed) return bookingError(404, 'Booking endpoint not found.', allowedOrigin);

  if (!env.CLERK_SECRET_KEY) {
    return bookingError(503, 'Booking authentication is not configured in Cloudflare.', allowedOrigin);
  }

  const authorization = request.headers.get('Authorization') ?? '';
  const bearer = authorization.match(/^Bearer\s+(.+)$/i);
  if (!bearer) return bookingError(401, 'Sign in is required.', allowedOrigin);

  let claims;
  try {
    claims = await verifyClerkToken(bearer[1], {
      secretKey: env.CLERK_SECRET_KEY,
      authorizedParties: [...allowedOrigins],
    });
  } catch {
    return bookingError(401, 'Your sign-in token is invalid or expired.', allowedOrigin);
  }

  const userId = claims.sub;
  if (typeof userId !== 'string' || userId.length === 0) {
    return bookingError(401, 'Your sign-in token is invalid.', allowedOrigin);
  }

  const adminIds = (env.ADMIN_CLERK_USER_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  const isAdmin = adminIds.includes(userId);

  if (path === '/api/bookings/admin') {
    if (!isAdmin) return bookingError(403, 'Booking administrator access is required.', allowedOrigin);
    if (request.method === 'GET') {
      return withBookingDatabase(env, allowedOrigin, async (db) => {
        const result = await db.query(`
          SELECT
            s."id", s."startAt", s."endAt", s."isBooked", s."createdAt",
            b."id" AS "bookingId",
            b."studentUserId" AS "studentUserId",
            b."question" AS "question",
            b."meetLink" AS "meetLink",
            b."createdAt" AS "bookingCreatedAt"
          FROM "BookingSlot" AS s
          LEFT JOIN "Booking" AS b ON b."slotId" = s."id"
          ORDER BY s."startAt" ASC
        `);

        return bookingJson({
          slots: result.rows.map((row) => ({
            id: row.id,
            startAt: row.startAt,
            endAt: row.endAt,
            isBooked: row.isBooked,
            booking: row.bookingId
              ? {
                  id: row.bookingId,
                  studentUserId: row.studentUserId,
                  question: row.question,
                  meetLink: row.meetLink ?? null,
                  createdAt: row.bookingCreatedAt,
                }
              : null,
          })),
        }, allowedOrigin);
      });
    }
  }

  if (path === '/api/bookings/slots' && request.method === 'GET') {
    return withBookingDatabase(env, allowedOrigin, async (db) => {
      const slots = await db.query(`
        SELECT "id", "startAt", "endAt", "isBooked"
        FROM "BookingSlot"
        WHERE "startAt" >= NOW()
        ORDER BY "startAt" ASC
      `);
      const bookings = await db.query(`
        SELECT "slotId", "question", "createdAt", "meetLink"
        FROM "Booking"
        WHERE "studentUserId" = $1
        ORDER BY "createdAt" DESC
      `, [userId]);

      return bookingJson({ slots: slots.rows, bookings: bookings.rows }, allowedOrigin);
    });
  }

  if (path === '/api/bookings/slots' && request.method === 'POST') {
    if (!isAdmin) return bookingError(403, 'Booking administrator access is required.', allowedOrigin);
    const body = await readBookingBody(request, allowedOrigin);
    if (body instanceof Response) return body;

    if (typeof body.startAt !== 'string' || typeof body.endAt !== 'string') {
      return bookingError(400, 'Start and end times are required.', allowedOrigin);
    }
    const startAt = new Date(body.startAt);
    const endAt = new Date(body.endAt);
    if (
      Number.isNaN(startAt.getTime()) ||
      Number.isNaN(endAt.getTime()) ||
      startAt <= new Date() ||
      endAt <= startAt
    ) {
      return bookingError(400, 'Enter a future start time and a later end time.', allowedOrigin);
    }

    return withBookingDatabase(env, allowedOrigin, async (db) => {
      try {
        const result = await db.query(`
          INSERT INTO "BookingSlot" ("startAt", "endAt")
          VALUES ($1, $2)
          RETURNING "id", "startAt", "endAt", "isBooked"
        `, [startAt, endAt]);
        return bookingJson({ slot: result.rows[0] }, allowedOrigin, 201);
      } catch (error) {
        if (error?.code === '23P01') {
          throw new BookingApiError(409, 'This time overlaps an existing slot.');
        }
        throw error;
      }
    });
  }

  if (path === '/api/bookings/book' && request.method === 'POST') {
    const body = await readBookingBody(request, allowedOrigin);
    if (body instanceof Response) return body;
    if (typeof body.slotId !== 'string' || body.slotId.length > 100) {
      return bookingError(400, 'A valid slot is required.', allowedOrigin);
    }
    if (typeof body.question !== 'string') {
      return bookingError(400, 'Add a question before booking.', allowedOrigin);
    }
    const question = body.question.trim();
    const questionLength = [...question].length;
    if (questionLength < 3 || questionLength > 1200) {
      return bookingError(400, 'Your question must be between 3 and 1200 characters.', allowedOrigin);
    }

    return withBookingDatabase(env, allowedOrigin, async (db) => {
      await db.query('BEGIN');
      try {
        const slot = await db.query(`
          SELECT "id", "startAt", "endAt", "isBooked"
          FROM "BookingSlot"
          WHERE "id" = $1
          FOR UPDATE
        `, [body.slotId]);

        if (slot.rowCount === 0) {
          throw new BookingApiError(404, 'That slot no longer exists.');
        }
        if (slot.rows[0].isBooked || new Date(slot.rows[0].startAt) <= new Date()) {
          throw new BookingApiError(409, 'That slot is already booked or has passed.');
        }

        const booking = await db.query(`
          INSERT INTO "Booking" ("slotId", "studentUserId", "question")
          VALUES ($1, $2, $3)
          RETURNING "id", "slotId", "question", "createdAt"
        `, [body.slotId, userId, question]);
        await db.query(`
          UPDATE "BookingSlot"
          SET "isBooked" = true
          WHERE "id" = $1
        `, [body.slotId]);
        await db.query('COMMIT');

        const bookingRow = booking.rows[0];
        const slotRow    = slot.rows[0];

        // Use waitUntil to ensure the fetch completes even after response is sent
        const nextjsOrigin = env.NEXTJS_URL ?? 'https://cbse.phyziks.space';
        const meetFetch = fetch(`${nextjsOrigin}/api/internal/create-meet`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-internal-secret': env.INTERNAL_API_SECRET ?? '',
          },
          body: JSON.stringify({
            bookingId:    bookingRow.id,
            slotId:       body.slotId,
            studentUserId: userId,
            question,
            startIso:     new Date(slotRow.startAt).toISOString(),
            endIso:       new Date(slotRow.endAt).toISOString(),
          }),
        }).then(r => r.json()).then(d => {
          console.log('[worker] create-meet result:', JSON.stringify(d));
        }).catch(err => console.error('[worker] create-meet call failed:', err?.message));

        // waitUntil keeps the Worker alive until the Meet link is created
        if (typeof ctx !== 'undefined' && ctx?.waitUntil) {
          ctx.waitUntil(meetFetch);
        }

        return bookingJson({ booking: bookingRow }, allowedOrigin, 201);
      } catch (error) {
        try {
          await db.query('ROLLBACK');
        } catch (rollbackError) {
          console.error('[worker] Booking transaction rollback failed:', rollbackError?.message ?? 'unknown error');
        }
        throw error;
      }
    });
  }

  const slotId = path.slice('/api/bookings/slots/'.length);
  if (request.method === 'DELETE' && slotId) {
    if (!isAdmin) return bookingError(403, 'Booking administrator access is required.', allowedOrigin);
    return withBookingDatabase(env, allowedOrigin, async (db) => {
      const result = await db.query(`
        DELETE FROM "BookingSlot"
        WHERE "id" = $1 AND "isBooked" = false
        RETURNING "id"
      `, [slotId]);
      if (result.rowCount === 0) {
        const existing = await db.query('SELECT "id" FROM "BookingSlot" WHERE "id" = $1', [slotId]);
        if (existing.rowCount === 0) throw new BookingApiError(404, 'Slot not found.');
        throw new BookingApiError(409, 'Booked slots cannot be removed.');
      }
      return bookingJson({ ok: true }, allowedOrigin);
    });
  }

  return bookingError(404, 'Booking endpoint not found.', allowedOrigin);
}

async function readBookingBody(request, allowedOrigin) {
  try {
    const body = await request.json();
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return bookingError(400, 'Invalid request body.', allowedOrigin);
    }
    return body;
  } catch {
    return bookingError(400, 'Invalid request body.', allowedOrigin);
  }
}

async function withBookingDatabase(env, allowedOrigin, action) {
  if (!env.HYPERDRIVE?.connectionString) {
    return bookingError(503, 'Booking database is not connected in Cloudflare.', allowedOrigin);
  }

  const db = new Client({ connectionString: env.HYPERDRIVE.connectionString });
  try {
    await db.connect();
    // Fire-and-forget cleanup — delete past slots before every booking operation
    void cleanupOldSlots(db);
    return await action(db);
  } catch (error) {
    if (error instanceof BookingApiError) {
      return bookingError(error.status, error.message, allowedOrigin);
    }
    console.error('[worker] Booking database request failed:', error?.code ?? error?.message ?? 'unknown error');
    return bookingError(500, 'Booking request failed. Please try again.', allowedOrigin);
  } finally {
    await db.end();
  }
}

function bookingJson(data, allowedOrigin, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'private, no-store',
      ...corsHeaders(allowedOrigin),
    },
  });
}

function bookingError(status, message, allowedOrigin) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'private, no-store',
      ...corsHeaders(allowedOrigin),
    },
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// AWS Signature V4 — required for Backblaze B2 S3-compatible API
// Uses virtual-hosted style: https://<bucket>.s3.<region>.backblazeb2.com/<key>
// ─────────────────────────────────────────────────────────────────────────────

async function fetchFromB2({ keyId, appKey, bucket, objectKey }) {
  // Use cached auth token — avoids b2_authorize_account on every segment request
  const { token, downloadUrl } = await getB2Auth(keyId, appKey);
  const fileUrl = `${downloadUrl}/file/${bucket}/${objectKey}`;
  return fetch(fileUrl, {
    headers: { Authorization: token },
    cf: { cacheEverything: false, cacheTtl: 0 },
  });
}

// Extract region from B2 endpoint, e.g. "https://s3.eu-central-003.backblazeb2.com" → "eu-central-003"
function extractRegion(endpoint) {
  const m = endpoint.match(/s3\.([^.]+)\.backblazeb2\.com/);
  return m ? m[1] : 'us-west-004';
}

// ─────────────────────────────────────────────────────────────────────────────
// HLS manifest rewriter — ABR aware
//
// Handles two manifest types:
//   A. Master playlist  (master.m3u8)
//      URIs are sub-playlist paths like "stream_0/index.m3u8"
//      Base = directory containing master.m3u8
//
//   B. Sub-playlist  (stream_N/index.m3u8)
//      URIs are segment paths like "seg000.ts"
//      Base = directory containing this sub-playlist (stream_N/)
//
// In both cases we resolve relative URIs against the current file's directory,
// then prepend the Worker origin and append ?token=<jwt>.
// ─────────────────────────────────────────────────────────────────────────────

function rewriteManifest(body, token, requestUrl) {
  // Directory of the current manifest file
  // e.g. /videos/clxyz123/master.m3u8      → /videos/clxyz123/
  //      /videos/clxyz123/stream_0/index.m3u8 → /videos/clxyz123/stream_0/
  const pathParts = requestUrl.pathname.split('/');            // [..., 'stream_0', 'index.m3u8']
  const dirParts  = pathParts.slice(0, pathParts.length - 1); // [..., 'stream_0']
  const baseDir   = `${requestUrl.origin}${dirParts.join('/')}/`;

  const lines = body.split('\n');

  const rewritten = lines.map((line) => {
    const trimmed = line.trim();

    // Skip blank lines and comment/tag lines
    if (trimmed === '' || trimmed.startsWith('#')) return line;

    // URI line — segment (.ts, .m4s, fmp4) or sub-playlist (.m3u8)
    if (!trimmed.match(/\.(ts|m4s|aac|mp4|fmp4|m3u8)(\?.*)?$/i)) return line;

    let resolved;
    if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
      // Already absolute — just add / replace token
      const u = new URL(trimmed);
      u.searchParams.set('token', token);
      resolved = u.toString();
    } else if (trimmed.startsWith('/')) {
      // Root-relative
      resolved = `${requestUrl.origin}${trimmed}?token=${encodeURIComponent(token)}`;
    } else {
      // Relative to current directory — most common case
      // e.g. "seg000.ts"      from stream_0/index.m3u8 → /videos/clxyz123/stream_0/seg000.ts
      //      "stream_0/index.m3u8" from master.m3u8    → /videos/clxyz123/stream_0/index.m3u8
      resolved = `${baseDir}${trimmed}?token=${encodeURIComponent(token)}`;
    }

    return resolved;
  });

  return rewritten.join('\n');
}

// ─────────────────────────────────────────────────────────────────────────────
// JWT verification (HMAC-SHA256 — matches src/lib/video-token.ts)
// ─────────────────────────────────────────────────────────────────────────────

async function verifyToken(token, secret) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed token.');

  const [headerB64, payloadB64, sigB64] = parts;
  const data = `${headerB64}.${payloadB64}`;

  const keyData   = new TextEncoder().encode(secret);
  const cryptoKey = await crypto.subtle.importKey(
    'raw', keyData, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'],
  );

  const signature = base64urlToBytes(sigB64);
  const valid     = await crypto.subtle.verify('HMAC', cryptoKey, signature, new TextEncoder().encode(data));
  if (!valid) throw new Error('Invalid token signature.');

  const payload = JSON.parse(new TextDecoder().decode(base64urlToBytes(payloadB64)));
  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) throw new Error('Token has expired.');
  if (!payload.chapterId) throw new Error('Token missing chapterId.');

  return payload;
}

// ─────────────────────────────────────────────────────────────────────────────
// Crypto helpers
// ─────────────────────────────────────────────────────────────────────────────

async function sha256hex(message) {
  const data   = new TextEncoder().encode(message);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return toHex(new Uint8Array(digest));
}

async function hmacSha256(key, message) {
  return new Uint8Array(await hmacSha256Raw(
    typeof key === 'string' ? new TextEncoder().encode(key) : key,
    message,
  ));
}

async function hmacSha256Raw(keyBytes, message) {
  const cryptoKey = await crypto.subtle.importKey(
    'raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  return crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(message));
}

function toHex(bytes) {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

function base64urlToBytes(b64url) {
  const b64    = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - b64.length % 4) % 4);
  const binary = atob(padded);
  const bytes  = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function corsHeaders(allowedOrigin) {
  return {
    'Access-Control-Allow-Origin':  allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, HEAD, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Range, Content-Type',
    'Access-Control-Max-Age':       '86400',
  };
}

function errorResponse(status, message, allowedOrigin) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(allowedOrigin) },
  });
}
