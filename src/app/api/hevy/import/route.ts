import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getHevyConfig } from "@/lib/config";
import { HevyApiClient, HevyApiError } from "@/lib/hevy-client";
import { buildImportResult } from "@/lib/hevy-import";
import type { HevyTokenBundle } from "@/lib/hevy-oauth";
import {
  RefreshContendedError,
  auditBestEffort,
  refreshBundle,
  resolveSession,
} from "@/lib/supabase";
import {
  HEVY_SESSION_COOKIE,
  encryptSession,
  needsRefresh,
  readSessionCookie,
  sessionCookieOptions,
} from "@/lib/hevy-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Real Hevy import for the connected user. Tokens never leave the server:
 * the response contains only normalized verdict data. No Hevy writes.
 */
export async function GET(request: Request) {
  const result = getHevyConfig();
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: "missing-config" },
      { status: 503 },
    );
  }
  const { config } = result;

  const cookieStore = await cookies();
  const cookieBundle = readSessionCookie(
    cookieStore.get(HEVY_SESSION_COOKIE)?.value,
    config.encryptionKey,
  );
  if (!cookieBundle) {
    return NextResponse.json({ ok: false, error: "no-session" }, { status: 401 });
  }

  // Supabase is source of truth when configured; legacy cookie sessions are
  // migrated on this first successful resolve. No Supabase = cookie only.
  const session = await resolveSession(cookieBundle, config.encryptionKey);
  let bundle = session.bundle;
  let cookieStale = session.cookieStale;
  const rotate = async (force = false): Promise<string> => {
    // Serialized per user via oauth_tokens.refresh_locked_until when a store
    // is available; refresh tokens rotate and are single-use.
    bundle = await refreshBundle({ config, bundle, store: session.store, force });
    cookieStale = true;
    return bundle.accessToken;
  };

  try {
    if (needsRefresh(bundle)) await rotate();

    const client = new HevyApiClient({ accessToken: bundle.accessToken, refresh: () => rotate(true) });
    const workoutPayloads = await client.fetchWorkouts();
    const routinePayloads = await client.fetchRoutines();

    const verdict = buildImportResult(workoutPayloads, routinePayloads, bundle.username);
    await auditBestEffort(session.store, bundle.dbUserId ?? null, "import", {
      workouts: verdict.importedWorkouts,
      routines: verdict.importedRoutines,
    });
    const response = NextResponse.json({ ok: true, ...verdict });
    if (cookieStale) {
      response.cookies.set(
        HEVY_SESSION_COOKIE,
        encryptSession(bundle as HevyTokenBundle, config.encryptionKey),
        sessionCookieOptions(request.url),
      );
    }
    return response;
  } catch (error) {
    if (error instanceof RefreshContendedError) {
      return NextResponse.json(
        { ok: false, error: "refresh-in-progress" },
        { status: 502 },
      );
    }
    const status = error instanceof HevyApiError ? error.status : undefined;
    const refreshFailed =
      error instanceof Error && error.message.startsWith("Hevy token request failed");
    if (status === 401 || status === 403 || refreshFailed) {
      const response = NextResponse.json(
        { ok: false, error: "session-expired" },
        { status: 401 },
      );
      response.cookies.delete(HEVY_SESSION_COOKIE);
      return response;
    }
    return NextResponse.json({ ok: false, error: "hevy-unavailable" }, { status: 502 });
  }
}
