import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getHevyConfig } from "@/lib/config";
import { encryptJson } from "@/lib/crypto";
import {
  HEVY_SESSION_COOKIE,
  readSessionCookie,
} from "@/lib/hevy-session";
import {
  RefreshContendedError,
  refreshBundle,
  resolveSession,
} from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const result = getHevyConfig();
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: "Hevy OAuth is not configured.", missing: result.missing },
      { status: 503 },
    );
  }

  const cookieStore = await cookies();
  const cookieBundle = readSessionCookie(
    cookieStore.get(HEVY_SESSION_COOKIE)?.value,
    result.config.encryptionKey,
  );
  if (!cookieBundle) {
    return NextResponse.json({ ok: false, error: "No Hevy session." }, { status: 401 });
  }

  try {
    const session = await resolveSession(cookieBundle, result.config.encryptionKey);
    // Per-user DB lock when Supabase is configured: Hevy refresh tokens
    // rotate and are single-use.
    const refreshed = await refreshBundle({
      config: result.config,
      bundle: session.bundle,
      store: session.store,
      force: true,
    });
    const response = NextResponse.json({ ok: true, expiresAt: refreshed.expiresAt });
    response.cookies.set(
      HEVY_SESSION_COOKIE,
      encryptJson(refreshed, result.config.encryptionKey),
      {
        httpOnly: true,
        sameSite: "lax",
        secure: new URL(request.url).protocol === "https:",
        path: "/",
        maxAge: 60 * 60 * 24 * 30,
      },
    );
    return response;
  } catch (error) {
    if (error instanceof RefreshContendedError) {
      return NextResponse.json(
        { ok: false, error: "Hevy token refresh already in progress." },
        { status: 502 },
      );
    }
    return NextResponse.json({ ok: false, error: "Hevy token refresh failed." }, { status: 502 });
  }
}
