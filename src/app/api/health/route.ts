import { NextResponse } from "next/server";
import { getHevyConfig, HEVY_SCOPES } from "@/lib/config";
import { isSupabaseConfigured } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  const result = getHevyConfig();
  return NextResponse.json({
    ok: true,
    demo: true,
    hevyOAuthConfigured: result.ok,
    supabaseConfigured: isSupabaseConfigured(),
    missingEnv: result.ok ? [] : result.missing,
    scopes: HEVY_SCOPES,
  });
}
