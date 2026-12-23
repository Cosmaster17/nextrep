import { decryptJson, encryptJson } from "./crypto";
import type { HevyTokenBundle } from "./hevy-oauth";

/**
 * Server-only helpers for the encrypted httpOnly Hevy session cookie.
 * Production persistence belongs in Supabase; this keeps the MVP session
 * handling in one place until then.
 */

export const HEVY_SESSION_COOKIE = "nextrep_hevy_session";

export function isTokenBundle(value: unknown): value is HevyTokenBundle {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.accessToken === "string" &&
    record.accessToken.length > 0 &&
    typeof record.refreshToken === "string" &&
    record.refreshToken.length > 0 &&
    typeof record.expiresAt === "string"
  );
}

export function readSessionCookie(
  encrypted: string | undefined,
  encryptionKey: string,
): HevyTokenBundle | null {
  if (!encrypted) return null;
  try {
    const bundle = decryptJson<unknown>(encrypted, encryptionKey);
    return isTokenBundle(bundle) ? bundle : null;
  } catch {
    return null;
  }
}

/** Refresh proactively when the access token is expired or about to expire. */
export function needsRefresh(bundle: HevyTokenBundle, now = Date.now(), skewMs = 120_000): boolean {
  const expiresAt = Date.parse(bundle.expiresAt);
  if (Number.isNaN(expiresAt)) return true;
  return expiresAt - skewMs <= now;
}

export function sessionCookieOptions(requestUrl: string) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: new URL(requestUrl).protocol === "https:",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  };
}

export function encryptSession(bundle: HevyTokenBundle, encryptionKey: string): string {
  return encryptJson(bundle, encryptionKey);
}
