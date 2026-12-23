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
  RoutineCopyError,
  buildRoutineCopyPayload,
  extractRawRoutines,
  extractRawWorkouts,
  extractRoutineId,
  extractRoutineRecord,
  findExistingCopy,
  rawRoutineFromWorkout,
  verifyReadBack,
} from "@/lib/hevy-routine-copy";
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
 * Create the approved NextRep routine copy on Hevy.
 *
 * The client sends only routineId + routineFingerprint + approvedChangeIds.
 * The server re-imports workouts/routines, re-derives the deterministic diff
 * and validates that the routine and every approved change are unchanged
 * (409 otherwise, no write). The original routine is never modified.
 */
export async function POST(request: Request) {
  const result = getHevyConfig();
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: "missing-config" }, { status: 503 });
  }
  const { config } = result;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid-request" }, { status: 400 });
  }
  const record =
    typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const routineId = typeof record.routineId === "string" ? record.routineId : "";
  const fingerprint =
    typeof record.routineFingerprint === "string" ? record.routineFingerprint : "";
  const approvedChangeIds = Array.isArray(record.approvedChangeIds)
    ? record.approvedChangeIds.filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      )
    : [];
  if (!routineId || !fingerprint || approvedChangeIds.length === 0 || approvedChangeIds.length > 3) {
    return NextResponse.json({ ok: false, error: "invalid-request" }, { status: 400 });
  }

  const cookieStore = await cookies();
  const cookieBundle = readSessionCookie(
    cookieStore.get(HEVY_SESSION_COOKIE)?.value,
    config.encryptionKey,
  );
  if (!cookieBundle) {
    return NextResponse.json({ ok: false, error: "no-session" }, { status: 401 });
  }

  const session = await resolveSession(cookieBundle, config.encryptionKey);
  let bundle = session.bundle;
  let cookieStale = session.cookieStale;
  const rotate = async (force = false): Promise<string> => {
    bundle = await refreshBundle({ config, bundle, store: session.store, force });
    cookieStale = true;
    return bundle.accessToken;
  };
  const withSession = (response: NextResponse): NextResponse => {
    if (cookieStale) {
      response.cookies.set(
        HEVY_SESSION_COOKIE,
        encryptSession(bundle as HevyTokenBundle, config.encryptionKey),
        sessionCookieOptions(request.url),
      );
    }
    return response;
  };

  try {
    if (needsRefresh(bundle)) await rotate();
    const client = new HevyApiClient({ accessToken: bundle.accessToken, refresh: () => rotate(true) });
    const workoutPayloads = await client.fetchWorkouts();
    const routinePayloads = await client.fetchRoutines();
    const verdict = buildImportResult(workoutPayloads, routinePayloads, bundle.username);

    if (
      !verdict.routine ||
      verdict.routine.id !== routineId ||
      verdict.routineFingerprint !== fingerprint
    ) {
      return withSession(
        NextResponse.json({ ok: false, error: "diff-changed" }, { status: 409 }),
      );
    }
    const approved = verdict.changes.filter((change) =>
      approvedChangeIds.includes(change.id),
    );
    if (approved.length !== new Set(approvedChangeIds).size) {
      return withSession(
        NextResponse.json({ ok: false, error: "diff-changed" }, { status: 409 }),
      );
    }

    const rawRoutines = extractRawRoutines(routinePayloads);
    let rawRoutine = rawRoutines.find(
      (raw) => typeof raw.id === "string" && raw.id === routineId,
    );
    if (!rawRoutine && verdict.routineSource === "latest-workout") {
      const latestWorkout = extractRawWorkouts(workoutPayloads).at(-1);
      if (latestWorkout) {
        rawRoutine = rawRoutineFromWorkout(latestWorkout, verdict.routine.title);
      }
    }
    if (!rawRoutine) {
      return withSession(
        NextResponse.json({ ok: false, error: "diff-changed" }, { status: 409 }),
      );
    }

    const payload = buildRoutineCopyPayload(rawRoutine, approved);
    const appliedChanges = approved.map((change) => ({
      id: change.id,
      exerciseName: change.exerciseName,
      before: change.before[0],
      after: change.after[0],
    }));

    const existing = findExistingCopy(rawRoutines, payload);
    if (existing) {
      if (session.store && bundle.dbUserId) {
        await session.store
          .insertPrescription({
            dbUserId: bundle.dbUserId,
            sourceRoutineId: routineId,
            sourceRoutineTitle: verdict.routine.title,
            proposedChanges: appliedChanges,
            decisions: Object.fromEntries(approvedChangeIds.map((id) => [id, "approved"])),
            status: "verified",
            createdRoutineId: existing.id,
          })
          .catch(() => null);
      }
      await auditBestEffort(session.store, bundle.dbUserId ?? null, "routine_copy_already_exists", {
        routineId: existing.id,
        title: existing.title,
        changes: appliedChanges.map((change) => change.id),
      });
      return withSession(
        NextResponse.json({
          ok: true,
          alreadyExists: true,
          routineId: existing.id,
          title: existing.title,
          appliedChanges,
          verified: true,
        }),
      );
    }

    // Record the approved prescription before the Hevy write (best effort:
    // persistence must never block or duplicate the approved creation).
    let prescriptionId: string | null = null;
    if (session.store && bundle.dbUserId) {
      prescriptionId = await session.store
        .insertPrescription({
          dbUserId: bundle.dbUserId,
          sourceRoutineId: routineId,
          sourceRoutineTitle: verdict.routine.title,
          proposedChanges: appliedChanges,
          decisions: Object.fromEntries(approvedChangeIds.map((id) => [id, "approved"])),
          status: "proposed",
        })
        .catch(() => null);
    }

    const created = await client.createRoutine(payload);
    const createdId = extractRoutineId(created);
    let verified = false;
    if (createdId) {
      try {
        const readBack = await client.getRoutine(createdId);
        verified = verifyReadBack(extractRoutineRecord(readBack), payload);
      } catch {
        verified = false;
      }
    }

    if (session.store && prescriptionId) {
      await session.store
        .updatePrescription(prescriptionId, {
          status: verified ? "verified" : "applied",
          createdRoutineId: createdId,
        })
        .catch(() => undefined);
    }
    await auditBestEffort(session.store, bundle.dbUserId ?? null, "routine_copy_created", {
      routineId: createdId,
      title: payload.routine.title,
      verified,
      changes: appliedChanges.map((change) => change.id),
    });

    return withSession(
      NextResponse.json({
        ok: true,
        alreadyExists: false,
        routineId: createdId,
        title: payload.routine.title,
        appliedChanges,
        verified,
      }),
    );
  } catch (error) {
    await auditBestEffort(session.store, bundle.dbUserId ?? null, "routine_copy_failed", {
      routineId,
      error:
        error instanceof RoutineCopyError
          ? error.code
          : error instanceof RefreshContendedError
            ? "refresh-in-progress"
            : error instanceof HevyApiError
              ? `hevy-${error.status}`
              : "unknown",
    });
    if (error instanceof RefreshContendedError) {
      return withSession(
        NextResponse.json({ ok: false, error: "refresh-in-progress" }, { status: 502 }),
      );
    }
    if (error instanceof RoutineCopyError) {
      const status = error.code === "diff-changed" ? 409 : 422;
      return withSession(NextResponse.json({ ok: false, error: error.code }, { status }));
    }
    const status = error instanceof HevyApiError ? error.status : undefined;
    const refreshFailed =
      error instanceof Error && error.message.startsWith("Hevy token request failed");
    if (status === 401 || refreshFailed) {
      const response = NextResponse.json(
        { ok: false, error: "session-expired" },
        { status: 401 },
      );
      response.cookies.delete(HEVY_SESSION_COOKIE);
      return response;
    }
    if (status === 403) {
      return withSession(
        NextResponse.json({ ok: false, error: "hevy-forbidden" }, { status: 403 }),
      );
    }
    return withSession(
      NextResponse.json({ ok: false, error: "hevy-unavailable" }, { status: 502 }),
    );
  }
}
