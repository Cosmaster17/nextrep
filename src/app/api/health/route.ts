import { NextResponse } from "next/server";
import { getHevyConfig, HEVY_SCOPES } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  const result = getHevyConfig();
  return NextResponse.json({
    ok: true,
    demo: true,
    hevyOAuthConfigured: result.ok,
    missingEnv: result.ok ? [] : result.missing,
    scopes: HEVY_SCOPES,
  });
}
