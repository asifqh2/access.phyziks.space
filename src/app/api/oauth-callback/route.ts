// Temporary OAuth2 callback — exchanges code for refresh token.
// Delete this file after getting the refresh token.
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code');
  if (!code) {
    return NextResponse.json({ error: 'No code in URL' }, { status: 400 });
  }

  const oauth2 = new google.auth.OAuth2(
    process.env.GOOGLE_OAUTH_CLIENT_ID,
    process.env.GOOGLE_OAUTH_CLIENT_SECRET,
    'https://cbse.phyziks.space/api/oauth-callback',
  );

  try {
    const { tokens } = await oauth2.getToken(code);
    return NextResponse.json({
      refresh_token: tokens.refresh_token,
      access_token:  tokens.access_token,
      message: 'Copy the refresh_token value and add it as GOOGLE_OAUTH_REFRESH_TOKEN in Vercel env vars. Then delete this endpoint.',
    });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
