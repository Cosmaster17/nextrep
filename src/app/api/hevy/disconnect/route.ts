import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getHevyConfig } from "@/lib/config";
import { createSupabaseStore, handleDisconnectRequest } from "@/lib/supabase";
import { HEVY_SESSION_COOKIE, readSessionCookie } from "@/lib/hevy-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Disconnect Hevy or delete all NextRep data for the session user.
 *
 * Body: { mode: "disconnect" | "delete", confirm: true }. Identity comes
 * only from the encrypted session cookie — client-supplied ids are ignored.
 * disconnect removes stored OAuth tokens and marks the user disconnected,
 * keeping historical NextRep data; delete removes every NextRep row for the
 * user. Workouts and routines on Hevy are never touched. The session cookie
 * is cleared on success; on a DB failure it is kept so the user can retry
 * (every step is idempotent). Tokens/secrets never appear in responses.
 */
export async function POST(request: Request) {
  const result = getHevyConfig();
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: "missing-config" }, { status: 503 });
  }
  const { config } = result;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid-request" }, { status: 400 });
  }

  const cookieStore = await cookies();
  const bundle = readSessionCookie(
    cookieStore.get(HEVY_SESSION_COOKIE)?.value,
    config.encryptionKey,
  );

  const outcome = await handleDisconnectRequest({
    body,
    bundle,
    store: createSupabaseStore(),
  });
  const response = NextResponse.json(outcome.body, { status: outcome.status });
  if (outcome.clearCookie) response.cookies.delete(HEVY_SESSION_COOKIE);
  return response;
}
