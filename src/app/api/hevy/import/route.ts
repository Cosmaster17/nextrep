import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getHevyConfig } from "@/lib/config";
import { HevyApiClient, HevyApiError } from "@/lib/hevy-client";
import { buildImportResult } from "@/lib/hevy-import";
import { refreshAccessToken, type HevyTokenBundle } from "@/lib/hevy-oauth";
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
  let bundle = readSessionCookie(
    cookieStore.get(HEVY_SESSION_COOKIE)?.value,
    config.encryptionKey,
  );
  if (!bundle) {
    return NextResponse.json({ ok: false, error: "no-session" }, { status: 401 });
  }

  let rotated = false;
  const rotate = async (): Promise<string> => {
    // Refresh tokens rotate and are single-use. Production must serialize
    // this per user with a database lock (Supabase) before wider rollout.
    const refreshed = await refreshAccessToken(config, bundle!.refreshToken);
    bundle = { ...bundle!, ...refreshed };
    rotated = true;
    return bundle.accessToken;
  };

  try {
    if (needsRefresh(bundle)) await rotate();

    const client = new HevyApiClient({ accessToken: bundle.accessToken, refresh: rotate });
    const workoutPayloads = await client.fetchWorkouts();
    const routinePayloads = await client.fetchRoutines();

    const verdict = buildImportResult(workoutPayloads, routinePayloads, bundle.username);
    const response = NextResponse.json({ ok: true, ...verdict });
    if (rotated) {
      response.cookies.set(
        HEVY_SESSION_COOKIE,
        encryptSession(bundle as HevyTokenBundle, config.encryptionKey),
        sessionCookieOptions(request.url),
      );
    }
    return response;
  } catch (error) {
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
