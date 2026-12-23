import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getHevyConfig } from "@/lib/config";
import { encryptJson, verifySignedValue } from "@/lib/crypto";
import { exchangeAuthorizationCode } from "@/lib/hevy-oauth";
import { auditBestEffort, createSupabaseStore } from "@/lib/supabase";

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
    // Persist encrypted tokens in Supabase when configured; the cookie keeps
    // the bundle plus the db user reference, and remains the fallback when
    // Supabase is absent or unreachable.
    const store = createSupabaseStore();
    if (store) {
      try {
        const dbUserId = await store.persistBundle(tokens, result.config.encryptionKey);
        if (dbUserId) tokens.dbUserId = dbUserId;
        await auditBestEffort(store, tokens.dbUserId ?? null, "oauth_connected", {
          username: tokens.username ?? null,
        });
      } catch {
        // Cookie-only session still works; migration retries on first import.
      }
    }
    const response = NextResponse.redirect(new URL("/?oauth=connected", origin));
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
