// Implements #46: Find the cause why AI interviewer stopped working
import { DEFAULT_RELAY_URL } from '@/lib/constants';

/**
 * Resolves the base WebSocket URL of the relay server (without the `/ws` path).
 *
 * Defaults to the production relay. Set `NEXT_PUBLIC_RELAY_URL` to override,
 * e.g. `ws://localhost:8081` when running the relay locally. The legacy
 * `NEXT_PUBLIC_RELAY_SERVER_URL` variable is intentionally ignored.
 * @returns Relay base URL with no trailing slash
 */
export function getRelayUrl(): string {
  const override = process.env.NEXT_PUBLIC_RELAY_URL?.trim();
  return (override || DEFAULT_RELAY_URL).replace(/\/+$/, '');
}
