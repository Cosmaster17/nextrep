import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getHevyConfig } from "@/lib/config";
import { signValue } from "@/lib/crypto";
import { buildAuthorizeUrl } from "@/lib/hevy-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const result = getHevyConfig();
  const origin = new URL(request.url).origin;
  if (!result.ok) {
    return NextResponse.redirect(new URL("/?oauth=missing-config", origin));
  }

  const state = randomBytes(32).toString("base64url");
  const signature = signValue(state, result.config.clientSecret);
  const response = NextResponse.redirect(buildAuthorizeUrl(result.config, state));
  response.cookies.set("nextrep_oauth_state", `${state}.${signature}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: origin.startsWith("https://"),
    path: "/api/hevy/callback",
    maxAge: 10 * 60,
  });
  return response;
}
