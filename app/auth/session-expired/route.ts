// Implements #49: Redirect loop between /login and /dashboard when the session is revoked
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { getAuthCookieNames } from '@/lib/auth-cookies';
import { LOGIN_PATH } from '@/lib/constants';

export const dynamic = 'force-dynamic';

/**
 * Drops stale Supabase auth cookies, then redirects to the login page.
 *
 * The middleware verifies the access token locally, so a revoked session with an
 * unexpired token still looks signed in there while `getUser()` rejects it. Pages
 * cannot delete the cookie themselves (Server Components are read-only), so they
 * redirect here; without this the two checks bounce the browser back and forth.
 */
export async function GET(request: Request) {
  const response = NextResponse.redirect(new URL(LOGIN_PATH, request.url));
  for (const name of getAuthCookieNames(cookies().getAll())) {
    response.cookies.delete(name);
  }
  return response;
}
