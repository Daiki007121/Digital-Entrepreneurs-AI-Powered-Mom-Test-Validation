// Implements #46: Find the cause why AI interviewer stopped working
import { DEFAULT_RELAY_URL } from '@/lib/constants';
import { getRelayUrl } from '@/lib/relay-url';

describe('getRelayUrl', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.NEXT_PUBLIC_RELAY_URL;
    delete process.env.NEXT_PUBLIC_RELAY_SERVER_URL;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('defaults to the production relay when no override is set', () => {
    expect(getRelayUrl()).toBe(DEFAULT_RELAY_URL);
    expect(DEFAULT_RELAY_URL).toBe('wss://digital-entrepreneurs-relay-daiki.fly.dev');
  });

  it('uses NEXT_PUBLIC_RELAY_URL when set (local development)', () => {
    process.env.NEXT_PUBLIC_RELAY_URL = 'ws://localhost:8081';
    expect(getRelayUrl()).toBe('ws://localhost:8081');
  });

  it('ignores the legacy NEXT_PUBLIC_RELAY_SERVER_URL variable', () => {
    process.env.NEXT_PUBLIC_RELAY_SERVER_URL = 'wss://digital-entrepreneurs-relay.fly.dev';
    expect(getRelayUrl()).toBe(DEFAULT_RELAY_URL);
  });

  it('strips trailing slashes so the /ws path is appended cleanly', () => {
    process.env.NEXT_PUBLIC_RELAY_URL = 'ws://localhost:8081/';
    expect(getRelayUrl()).toBe('ws://localhost:8081');
  });
});
