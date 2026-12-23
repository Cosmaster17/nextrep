import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getHevyConfig } from "@/lib/config";
import { encryptJson, verifySignedValue } from "@/lib/crypto";
import { exchangeAuthorizationCode } from "@/lib/hevy-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = url.origin;
  const result = getHevyConfig();
  if (!result.ok) return NextResponse.redirect(new URL("/?oauth=missing-config", origin));

  if (url.searchParams.get("error")) {
    return NextResponse.redirect(new URL("/?oauth=denied", origin));
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieStore = await cookies();
  const saved = cookieStore.get("nextrep_oauth_state")?.value;
  const [savedState, signature] = saved?.split(".") ?? [];

  if (!code || !state || !savedState || !signature || state !== savedState ||
      !verifySignedValue(savedState, signature, result.config.clientSecret)) {
    return NextResponse.redirect(new URL("/?oauth=invalid-state", origin));
  }

  try {
    const tokens = await exchangeAuthorizationCode(result.config, code);
    const response = NextResponse.redirect(new URL("/?oauth=connected", origin));
    // Local MVP session storage. Production: persist encrypted tokens in
    // Supabase oauth_tokens and keep only an opaque session id in the cookie.
    response.cookies.set(
      "nextrep_hevy_session",
      encryptJson(tokens, result.config.encryptionKey),
      {
        httpOnly: true,
        sameSite: "lax",
        secure: origin.startsWith("https://"),
        path: "/",
        maxAge: 60 * 60 * 24 * 30,
      },
    );
    response.cookies.delete("nextrep_oauth_state");
    return response;
  } catch {
    return NextResponse.redirect(new URL("/?oauth=token-error", origin));
  }
}
