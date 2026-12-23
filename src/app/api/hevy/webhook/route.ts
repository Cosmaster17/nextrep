import { NextResponse } from "next/server";
import { getHevyConfig } from "@/lib/config";
import { verifyHevyWebhookSignature } from "@/lib/crypto";
import { recordWebhookEventPersistent } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface HevyWebhookPayload {
  type?: string;
  workoutId?: string;
  userId?: string;
}

export async function POST(request: Request) {
  const result = getHevyConfig();
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: "Webhook is not configured." }, { status: 503 });
  }

  const rawBody = await request.text();
  const signature = request.headers.get("hevy-signature");
  if (!verifyHevyWebhookSignature(rawBody, signature, result.config.clientSecret)) {
    return NextResponse.json({ ok: false, error: "Invalid signature." }, { status: 401 });
  }

  let payload: HevyWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as HevyWebhookPayload;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON." }, { status: 400 });
  }

  if (payload.type !== "workout.created" || !payload.workoutId || !payload.userId) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const recorded = await recordWebhookEventPersistent({
    type: payload.type,
    workoutId: payload.workoutId,
    userId: payload.userId,
  });

  // Respond quickly. Idempotency is the Supabase webhook_events unique
  // insert when configured, local store otherwise; analysis runs later,
  // not inside Hevy's five-second webhook window.
  return NextResponse.json({ ok: true, duplicate: recorded.duplicate, queued: !recorded.duplicate });
}
