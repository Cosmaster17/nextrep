import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getHevyConfig } from "@/lib/config";
import { decryptJson, encryptJson } from "@/lib/crypto";
import { refreshAccessToken, type HevyTokenBundle } from "@/lib/hevy-oauth";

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
  const encrypted = cookieStore.get("nextrep_hevy_session")?.value;
  if (!encrypted) {
    return NextResponse.json({ ok: false, error: "No Hevy session." }, { status: 401 });
  }

  try {
    const current = decryptJson<HevyTokenBundle>(encrypted, result.config.encryptionKey);
    // Production must hold a per-user database lock here because Hevy refresh
    // tokens rotate and are single-use.
    const refreshed = await refreshAccessToken(result.config, current.refreshToken);
    const response = NextResponse.json({ ok: true, expiresAt: refreshed.expiresAt });
    response.cookies.set(
      "nextrep_hevy_session",
      encryptJson({ ...current, ...refreshed }, result.config.encryptionKey),
      {
        httpOnly: true,
        sameSite: "lax",
        secure: new URL(request.url).protocol === "https:",
        path: "/",
        maxAge: 60 * 60 * 24 * 30,
      },
    );
    return response;
  } catch {
    return NextResponse.json({ ok: false, error: "Hevy token refresh failed." }, { status: 502 });
  }
}
