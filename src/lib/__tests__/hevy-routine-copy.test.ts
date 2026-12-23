import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoutineChange } from "../engine";
import { HevyApiClient, HevyApiError } from "../hevy-client";
import {
  RoutineCopyError,
  buildRoutineCopyPayload,
  copyTitle,
  extractRoutineId,
  findExistingCopy,
  routineFingerprint,
  verifyReadBack,
} from "../hevy-routine-copy";

const rawRoutine = {
  id: "routine-b",
  title: "B | Full Body – Ipertrofia",
  folder_id: 7,
  notes: "Note originali",
  exercises: [
    {
      index: 0,
      title: "Hack Squat",
      exercise_template_id: "hack-id",
      supersets_id: 3,
      rest_seconds: "90",
      notes: "Piedi alti",
      sets: [
        { index: 0, type: "warmup", weight_kg: 20, reps: 10, rep_range: null },
        { index: 1, type: "normal", weight_kg: 50, reps: 10, rep_range: { start: 8, end: 12 } },
        { index: 2, type: "normal", weight_kg: 50, reps: 10, rep_range: { start: 8, end: 12 } },
      ],
    },
    {
      index: 1,
      title: "Cable Row",
      exercise_template_id: "row-id",
      superset_id: null,
      rest_seconds: 60,
      notes: null,
      sets: [{ index: 0, type: "normal", weight_kg: 45, reps: 12 }],
    },
  ],
};

const hackChange: RoutineChange = {
  id: "change-hack-id",
  exerciseId: "hack-id",
  exerciseName: "Hack Squat",
  priority: "primary",
  before: [
    { weightKg: 50, reps: 10 },
    { weightKg: 50, reps: 10 },
  ],
  after: [
    { weightKg: 52.5, reps: 8 },
    { weightKg: 50, reps: 10 },
  ],
  rationale: "test",
  safetyNote: "test",
};

describe("buildRoutineCopyPayload", () => {
  test("preserves warmup/superset/rest/notes/folder, applies only approved first working set", () => {
    const payload = buildRoutineCopyPayload(rawRoutine, [hackChange]);
    assert.equal(payload.routine.title, "B | Full Body – Ipertrofia · NextRep");
    assert.equal(payload.routine.folder_id, 7);
    assert.match(payload.routine.notes, /Note originali/);
    assert.match(payload.routine.notes, /originale non è stata modificata/);
    const hack = payload.routine.exercises[0];
    assert.equal(hack.superset_id, 3);
    assert.equal(hack.rest_seconds, 90);
    assert.equal(hack.notes, "Piedi alti");
    assert.deepEqual(hack.sets[0], { type: "warmup", weight_kg: 20, reps: 10, rep_range: null });
    assert.deepEqual(hack.sets[1], {
      type: "normal",
      weight_kg: 52.5,
      reps: 8,
      rep_range: { start: 8, end: 8 },
    });
    assert.deepEqual(hack.sets[2], {
      type: "normal",
      weight_kg: 50,
      reps: 10,
      rep_range: { start: 8, end: 12 },
    });
    // Unapproved exercise untouched.
    assert.equal(payload.routine.exercises[1].sets[0].weight_kg, 45);
  });

  test("diff changed when first working set no longer matches before", () => {
    const changed = structuredClone(rawRoutine);
    changed.exercises[0].sets[1].weight_kg = 55;
    assert.throws(
      () => buildRoutineCopyPayload(changed, [hackChange]),
      (error: unknown) => error instanceof RoutineCopyError && error.code === "diff-changed",
    );
  });

  test("not copyable without template id or approved changes", () => {
    const noTemplate = structuredClone(rawRoutine) as Record<string, unknown>;
    (noTemplate.exercises as Record<string, unknown>[])[0].exercise_template_id = null;
    assert.throws(
      () => buildRoutineCopyPayload(noTemplate, [hackChange]),
      (error: unknown) => error instanceof RoutineCopyError && error.code === "not-copyable",
    );
    assert.throws(() => buildRoutineCopyPayload(rawRoutine, []), RoutineCopyError);
  });

  test("title truncation keeps suffix", () => {
    const title = copyTitle("x".repeat(200));
    assert.ok(title.length <= 100);
    assert.ok(title.endsWith(" · NextRep"));
  });
});

describe("anti-duplicate and read-back", () => {
  test("finds identical existing copy, ignores different sets", () => {
    const payload = buildRoutineCopyPayload(rawRoutine, [hackChange]);
    const existing = {
      id: "copy-1",
      title: payload.routine.title,
      exercises: payload.routine.exercises.map((e) => ({
        exercise_template_id: e.exercise_template_id,
        supersets_id: e.superset_id,
        rest_seconds: String(e.rest_seconds),
        sets: e.sets,
      })),
    };
    assert.deepEqual(findExistingCopy([rawRoutine, existing], payload), {
      id: "copy-1",
      title: payload.routine.title,
    });
    const different = structuredClone(existing);
    different.exercises[0].sets[1].weight_kg = 60;
    assert.equal(findExistingCopy([different], payload), null);
    assert.equal(verifyReadBack(existing, payload), true);
    assert.equal(verifyReadBack(different, payload), false);
  });

  test("extracts id from object and array routine shapes", () => {
    assert.equal(extractRoutineId({ routine: { id: "a" } }), "a");
    assert.equal(extractRoutineId({ routine: [{ id: "b" }] }), "b");
    assert.equal(extractRoutineId({ routine: [] }), null);
    assert.equal(extractRoutineId(null), null);
  });

  test("fingerprint changes when diff changes", () => {
    const routine = { id: "r", title: "R", exercises: [] };
    assert.notEqual(
      routineFingerprint(routine, [hackChange]),
      routineFingerprint(routine, [{ ...hackChange, after: [{ weightKg: 55, reps: 8 }] }]),
    );
  });
});

describe("HevyApiClient routine copy calls", () => {
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });

  test("POST create + GET read-back with bearer, no body leak on error", async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    const payload = buildRoutineCopyPayload(rawRoutine, [hackChange]);
    const client = new HevyApiClient({
      accessToken: "token-a",
      fetchFn: async (url, init) => {
        calls.push({
          url: String(url),
          method: init?.method ?? "GET",
          body: typeof init?.body === "string" ? init.body : undefined,
        });
        assert.equal(
          (init?.headers as Record<string, string>).authorization,
          "Bearer token-a",
        );
        if (init?.method === "POST") return jsonResponse({ routine: [{ id: "copy-9" }] }, 201);
        return jsonResponse({
          routine: { id: "copy-9", title: payload.routine.title, exercises: payload.routine.exercises },
        });
      },
    });
    const created = await client.createRoutine(payload);
    const id = extractRoutineId(created);
    assert.equal(id, "copy-9");
    const readBack = await client.getRoutine(id!);
    assert.equal(calls[0].method, "POST");
    assert.match(calls[0].url, /\/v1\/routines$/);
    assert.match(calls[0].body ?? "", /NextRep/);
    assert.match(calls[1].url, /\/v1\/routines\/copy-9$/);
    assert.ok(readBack);

    const failing = new HevyApiClient({
      accessToken: "token-a",
      fetchFn: async () => jsonResponse({ secret_detail: "sensitive" }, 403),
    });
    await assert.rejects(failing.createRoutine(payload), (error: unknown) => {
      assert.ok(error instanceof HevyApiError);
      assert.equal(error.status, 403);
      assert.ok(!error.message.includes("sensitive"));
      return true;
    });
  });
});
