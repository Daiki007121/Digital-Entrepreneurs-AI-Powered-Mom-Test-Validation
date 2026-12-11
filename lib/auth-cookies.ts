// Implements #49: Redirect loop between /login and /dashboard when the session is revoked

/** Supabase SSR auth cookies: `sb-<ref>-auth-token`, its `.N` chunks, and the PKCE code verifier. */
const SUPABASE_AUTH_COOKIE_PATTERN = /^sb-.+-auth-token(\.\d+|-code-verifier)?$/;

/**
 * Tells whether a cookie holds Supabase auth state.
 * @param name - Cookie name
 * @returns True for the session cookie, its chunks, and the PKCE code verifier
 */
export function isSupabaseAuthCookie(name: string): boolean {
  return SUPABASE_AUTH_COOKIE_PATTERN.test(name);
}

/**
 * Picks the Supabase auth cookie names out of a request's cookies.
 * @param cookies - Cookies from the incoming request
 * @returns Names of the cookies that must be deleted to drop the session
 */
export function getAuthCookieNames(cookies: ReadonlyArray<{ name: string }>): string[] {
  return cookies.map((cookie) => cookie.name).filter(isSupabaseAuthCookie);
}
