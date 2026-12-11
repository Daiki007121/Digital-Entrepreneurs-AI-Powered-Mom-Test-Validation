// Implements #49: Redirect loop between /login and /dashboard when the session is revoked
import { getAuthCookieNames, isSupabaseAuthCookie } from '@/lib/auth-cookies';

describe('isSupabaseAuthCookie', () => {
  it('matches the Supabase session cookie', () => {
    expect(isSupabaseAuthCookie('sb-vkijunkgtfyhaqtbxphr-auth-token')).toBe(true);
  });

  it('matches chunked session cookies', () => {
    expect(isSupabaseAuthCookie('sb-abc-auth-token.0')).toBe(true);
    expect(isSupabaseAuthCookie('sb-abc-auth-token.12')).toBe(true);
  });

  it('matches the PKCE code verifier cookie', () => {
    expect(isSupabaseAuthCookie('sb-abc-auth-token-code-verifier')).toBe(true);
  });

  it('ignores unrelated cookies', () => {
    expect(isSupabaseAuthCookie('theme')).toBe(false);
    expect(isSupabaseAuthCookie('sb-abc-something-else')).toBe(false);
    expect(isSupabaseAuthCookie('not-sb-abc-auth-token')).toBe(false);
    expect(isSupabaseAuthCookie('sb-abc-auth-token.x')).toBe(false);
  });
});

describe('getAuthCookieNames', () => {
  it('returns only the Supabase auth cookie names', () => {
    const cookies = [
      { name: 'theme' },
      { name: 'sb-abc-auth-token.0' },
      { name: 'sb-abc-auth-token.1' },
      { name: '_ga' },
    ];
    expect(getAuthCookieNames(cookies)).toEqual(['sb-abc-auth-token.0', 'sb-abc-auth-token.1']);
  });

  it('returns an empty list when there are no auth cookies', () => {
    expect(getAuthCookieNames([{ name: 'theme' }])).toEqual([]);
  });
});
