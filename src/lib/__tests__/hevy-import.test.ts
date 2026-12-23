import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { HevyApiClient, HevyApiError } from "../hevy-client";
import {
  buildHistories,
  buildImportResult,
  normalizeRoutines,
  normalizeSets,
  normalizeWorkouts,
  selectRoutine,
} from "../hevy-import";
import { isTokenBundle, needsRefresh } from "../hevy-session";

const workout = (id: string, start: string, hackReps: number[]) => ({
  id,
  title: "B | Full Body – Ipertrofia",
  start_time: start,
  end_time: start,
  exercises: [
    {
      index: 0,
      title: "Hack Squat",
      exercise_template_id: "hack-id",
      sets: [
        { index: 0, type: "warmup", weight_kg: 20, reps: 10 },
        ...hackReps.map((reps, index) => ({
          index: index + 1,
          type: "normal",
          weight_kg: 50,
          reps,
        })),
      ],
    },
    {
      index: 1,
      title: "Pull Up",
      exercise_template_id: "pullup-id",
      sets: [
        { index: 0, type: "normal", weight_kg: null, reps: 8 },
        { index: 1, type: "failure", weight_kg: 0, reps: 6 },
        { index: 2, type: "normal", weight_kg: 0, reps: null },
      ],
    },
  ],
});

describe("normalizeSets", () => {
  test("excludes warmup, keeps failure, bodyweight weight 0, drops invalid reps", () => {
    const sets = normalizeSets([
      { type: "warmup", weight_kg: 20, reps: 10 },
      { type: "normal", weight_kg: 50, reps: 10 },
      { type: "failure", weight_kg: null, reps: 6 },
      { type: "dropset", weight_kg: 40, reps: 5 },
      { type: "normal", weight_kg: 50, reps: null },
      { type: "normal", weight_kg: 50, reps: 0 },
      "garbage",
    ]);
    assert.deepEqual(sets, [
      { weightKg: 50, reps: 10 },
      { weightKg: 0, reps: 6 },
      { weightKg: 40, reps: 5 },
    ]);
  });

  test("routine rep_range falls back to range start", () => {
    assert.deepEqual(
      normalizeSets([{ type: "normal", weight_kg: 30, reps: null, rep_range: { start: 8, end: 12 } }]),
      [{ weightKg: 30, reps: 8 }],
    );
  });
});

describe("buildImportResult", () => {
  const workoutsPayload = {
    page: 1,
    page_count: 1,
    workouts: [
      workout("w3", "2026-12-21T15:50:00Z", [10, 10, 10]),
      workout("w2", "2026-12-11T15:50:00Z", [10, 10, 10]),
      workout("w1", "2026-12-02T15:50:00Z", [10, 8, 8]),
    ],
  };
  const routinesPayload = {
    page: 1,
    page_count: 1,
    routines: [
      {
        id: "routine-b",
        title: "B | Full Body – Ipertrofia",
        exercises: [
          {
            title: "Hack Squat",
            exercise_template_id: "hack-id",
            sets: [
              { type: "warmup", weight_kg: 20, reps: 10 },
              { type: "normal", weight_kg: 50, reps: 10 },
              { type: "normal", weight_kg: 50, reps: 10 },
              { type: "normal", weight_kg: 50, reps: 10 },
            ],
          },
        ],
      },
    ],
  };

  test("chronological histories, autopilot detection, routine diff preview", () => {
    const result = buildImportResult([workoutsPayload], [routinesPayload], "tester");
    assert.equal(result.importedWorkouts, 3);
    assert.equal(result.importedRoutines, 1);
    assert.equal(result.routineSource, "hevy");
    assert.equal(result.summary?.latestTitle, "B | Full Body – Ipertrofia");
    // Latest: hack 30 reps + pull up 14 reps; warmup excluded.
    assert.equal(result.summary?.reps, 44);
    assert.equal(result.summary?.previousReps, 44);
    const hack = result.assessments.find((item) => item.exerciseId === "hack-id");
    assert.equal(hack?.status, "Pilota automatico");
    assert.equal(hack?.readyToProgress, true);
    assert.equal(result.changes.length, 1);
    assert.equal(result.changes[0].exerciseName, "Hack Squat");
    assert.ok(result.changes[0].after[0].weightKg > 50);
    assert.ok(result.changes[0].after[0].weightKg <= 52.5);
  });

  test("bodyweight history does not crash and volume stays 0", () => {
    const workouts = normalizeWorkouts([workoutsPayload]);
    const histories = buildHistories(workouts);
    const pullUp = histories.find((history) => history.id === "pullup-id");
    assert.equal(pullUp?.equipment, "bodyweight");
    assert.equal(pullUp?.sessions.length, 3);
  });

  test("defensive against garbage payloads", () => {
    const result = buildImportResult([null, { workouts: "no" }, 42], [undefined]);
    assert.equal(result.importedWorkouts, 0);
    assert.equal(result.summary, null);
    assert.deepEqual(result.assessments, []);
    assert.equal(result.routine, null);
  });

  test("routine selection falls back to latest workout", () => {
    const workouts = normalizeWorkouts([workoutsPayload]);
    const { routine, source } = selectRoutine([], workouts.at(-1));
    assert.equal(source, "latest-workout");
    assert.equal(routine?.exercises.length, 2);
    assert.deepEqual(normalizeRoutines([{ routines: [{ id: "x", title: "Vuota", exercises: [] }] }]), []);
  });
});

describe("HevyApiClient", () => {
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });

  test("paginates until page_count and sends bearer token", async () => {
    const seen: string[] = [];
    const client = new HevyApiClient({
      accessToken: "token-a",
      fetchFn: async (url, init) => {
        seen.push(String(url));
        assert.equal(
          (init?.headers as Record<string, string>).authorization,
          "Bearer token-a",
        );
        const page = Number(new URL(String(url)).searchParams.get("page"));
        return jsonResponse({
          page,
          page_count: 2,
          workouts: [{ id: `w${page}` }],
        });
      },
    });
    const payloads = await client.fetchWorkouts();
    assert.equal(payloads.length, 2);
    assert.match(seen[0], /\/v1\/workouts\?page=1&pageSize=10$/);
    assert.match(seen[1], /page=2/);
  });

  test("refreshes once on 401 and retries with the new token", async () => {
    let calls = 0;
    let refreshes = 0;
    const client = new HevyApiClient({
      accessToken: "expired",
      refresh: async () => {
        refreshes += 1;
        return "fresh";
      },
      fetchFn: async (_url, init) => {
        calls += 1;
        const auth = (init?.headers as Record<string, string>).authorization;
        if (auth === "Bearer expired") return jsonResponse({ error: "nope" }, 401);
        assert.equal(auth, "Bearer fresh");
        return jsonResponse({ page: 1, page_count: 1, routines: [] });
      },
    });
    await client.fetchRoutines();
    assert.equal(calls, 2);
    assert.equal(refreshes, 1);
    assert.equal(client.didRefresh, true);
  });

  test("non-401 errors throw without provider body", async () => {
    const client = new HevyApiClient({
      accessToken: "token",
      fetchFn: async () => jsonResponse({ secret_detail: "sensitive" }, 500),
    });
    await assert.rejects(client.fetchWorkouts(), (error: unknown) => {
      assert.ok(error instanceof HevyApiError);
      assert.equal(error.status, 500);
      assert.ok(!error.message.includes("sensitive"));
      return true;
    });
  });
});

describe("session helpers", () => {
  test("validates bundle shape and expiry skew", () => {
    const bundle = {
      accessToken: "a",
      refreshToken: "r",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    assert.equal(isTokenBundle(bundle), true);
    assert.equal(isTokenBundle({ accessToken: "a" }), false);
    assert.equal(needsRefresh(bundle), true); // inside 120s skew
    assert.equal(
      needsRefresh({ ...bundle, expiresAt: new Date(Date.now() + 3_600_000).toISOString() }),
      false,
    );
    assert.equal(needsRefresh({ ...bundle, expiresAt: "not-a-date" }), true);
  });
});
