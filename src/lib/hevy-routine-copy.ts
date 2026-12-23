import type { Routine, RoutineChange } from "./engine";

function normalizeTitle(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Pure construction/validation of a Hevy routine-copy payload.
 * No network, no tokens. The server re-imports and re-derives the diff,
 * then uses these helpers; client payloads are never trusted.
 */

export type RawRecord = Record<string, unknown>;

export interface HevyRoutineSetPayload {
  type: "warmup" | "normal" | "failure" | "dropset";
  weight_kg: number | null;
  reps: number | null;
  rep_range: { start: number; end: number } | null;
}

export interface HevyRoutineExercisePayload {
  exercise_template_id: string;
  superset_id: number | null;
  rest_seconds: number | null;
  notes: string | null;
  sets: HevyRoutineSetPayload[];
}

export interface HevyRoutineCopyPayload {
  routine: {
    title: string;
    folder_id: number | null;
    notes: string;
    exercises: HevyRoutineExercisePayload[];
  };
}

export class RoutineCopyError extends Error {
  readonly code: "diff-changed" | "not-copyable";
  constructor(code: "diff-changed" | "not-copyable", message: string) {
    super(message);
    this.name = "RoutineCopyError";
    this.code = code;
  }
}

function isRecord(value: unknown): value is RawRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}
function asInt(value: unknown): number | null {
  const n = asNumber(value);
  return n === undefined ? null : Math.round(n);
}

export function extractRawRoutines(payloads: unknown[]): RawRecord[] {
  const routines: RawRecord[] = [];
  for (const payload of payloads) {
    if (!isRecord(payload) || !Array.isArray(payload.routines)) continue;
    for (const raw of payload.routines) if (isRecord(raw)) routines.push(raw);
  }
  return routines;
}

export function extractRawWorkouts(payloads: unknown[]): RawRecord[] {
  const workouts: RawRecord[] = [];
  for (const payload of payloads) {
    if (!isRecord(payload) || !Array.isArray(payload.workouts)) continue;
    for (const raw of payload.workouts) if (isRecord(raw)) workouts.push(raw);
  }
  return workouts.sort((a, b) => {
    const at = Date.parse(asString(a.start_time) ?? asString(a.created_at) ?? "");
    const bt = Date.parse(asString(b.start_time) ?? asString(b.created_at) ?? "");
    return (Number.isNaN(at) ? 0 : at) - (Number.isNaN(bt) ? 0 : bt);
  });
}

/** Raw source for a routine reconstructed from the latest workout. */
export function rawRoutineFromWorkout(workout: RawRecord, title: string): RawRecord {
  return { id: undefined, title, folder_id: null, notes: null, exercises: workout.exercises };
}

export function copyTitle(originalTitle: string): string {
  const suffix = " · NextRep";
  const max = 100;
  const base = originalTitle.trim() || "Routine";
  if (base.endsWith(suffix)) return base.slice(0, max);
  return base.length + suffix.length <= max
    ? `${base}${suffix}`
    : `${base.slice(0, max - suffix.length).trimEnd()}${suffix}`;
}

/** Deterministic fingerprint of routine + proposed diff, for 409 checks. */
export function routineFingerprint(routine: Routine | null, changes: RoutineChange[]): string {
  const input = JSON.stringify({ routine, changes });
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `fnv1a-${hash.toString(16).padStart(8, "0")}-${input.length}`;
}

const SET_TYPES = new Set(["warmup", "normal", "failure", "dropset"]);

function normalizeSet(raw: RawRecord): HevyRoutineSetPayload {
  const typeRaw = asString(raw.type)?.toLowerCase();
  const type = (typeRaw && SET_TYPES.has(typeRaw) ? typeRaw : "normal") as HevyRoutineSetPayload["type"];
  const weight = asNumber(raw.weight_kg);
  let repRange: HevyRoutineSetPayload["rep_range"] = null;
  if (isRecord(raw.rep_range)) {
    const start = asInt(raw.rep_range.start);
    const end = asInt(raw.rep_range.end);
    if (start !== null && end !== null) repRange = { start, end };
  }
  return {
    type,
    weight_kg: weight === undefined ? null : weight,
    reps: asInt(raw.reps),
    rep_range: repRange,
  };
}

export function buildRoutineCopyPayload(
  rawRoutine: RawRecord,
  approvedChanges: RoutineChange[],
): HevyRoutineCopyPayload {
  if (approvedChanges.length === 0) {
    throw new RoutineCopyError("not-copyable", "No approved changes.");
  }
  const rawExercises = Array.isArray(rawRoutine.exercises) ? rawRoutine.exercises : [];
  if (rawExercises.length === 0) {
    throw new RoutineCopyError("not-copyable", "Routine has no exercises.");
  }
  const changesByExercise = new Map(approvedChanges.map((c) => [c.exerciseId, c]));
  const applied = new Set<string>();

  const exercises: HevyRoutineExercisePayload[] = rawExercises.map((rawExercise) => {
    if (!isRecord(rawExercise)) {
      throw new RoutineCopyError("not-copyable", "Routine exercise is malformed.");
    }
    const templateId = asString(rawExercise.exercise_template_id);
    if (!templateId) {
      throw new RoutineCopyError("not-copyable", "Exercise without template id cannot be copied.");
    }
    const rawSets = Array.isArray(rawExercise.sets) ? rawExercise.sets : [];
    const sets = rawSets.filter(isRecord).map(normalizeSet);
    if (sets.length === 0) {
      throw new RoutineCopyError("not-copyable", "Exercise without sets cannot be copied.");
    }
    const change = changesByExercise.get(templateId);
    if (change && !applied.has(change.id)) {
      const firstWorking = sets.find((set) => set.type !== "warmup");
      if (!firstWorking) {
        throw new RoutineCopyError("diff-changed", "Approved exercise has no working set.");
      }
      const before = change.before[0];
      const currentReps = firstWorking.reps ?? firstWorking.rep_range?.start ?? null;
      const currentWeight = firstWorking.weight_kg ?? 0;
      if (!before || Math.abs(currentWeight - before.weightKg) > 0.001 || currentReps !== before.reps) {
        throw new RoutineCopyError("diff-changed", "Routine changed since the diff was shown.");
      }
      const after = change.after[0];
      firstWorking.weight_kg = after.weightKg;
      firstWorking.reps = after.reps;
      if (firstWorking.rep_range) {
        firstWorking.rep_range = { start: after.reps, end: after.reps };
      }
      applied.add(change.id);
    }
    return {
      exercise_template_id: templateId,
      superset_id: asInt(rawExercise.superset_id ?? rawExercise.supersets_id),
      rest_seconds: asInt(rawExercise.rest_seconds),
      notes: asString(rawExercise.notes) ?? null,
      sets,
    };
  });

  if (applied.size !== approvedChanges.length) {
    throw new RoutineCopyError("diff-changed", "An approved change no longer matches the routine.");
  }

  const originalTitle = asString(rawRoutine.title) ?? "Routine";
  const folderId = asInt(rawRoutine.folder_id);
  const originalNotes = asString(rawRoutine.notes);
  const changeLines = approvedChanges.map(
    (c) => `- ${c.exerciseName}: prima serie ${c.before[0].weightKg} kg × ${c.before[0].reps} → ${c.after[0].weightKg} kg × ${c.after[0].reps}`,
  );
  const notes = [
    originalNotes,
    "Generata da NextRep con le micro-modifiche approvate dall'utente. La routine originale non è stata modificata.",
    ...changeLines,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    routine: {
      title: copyTitle(originalTitle),
      // Keep the original folder when it is a plain numeric id; otherwise
      // fall back to Hevy's default (null) rather than guessing.
      folder_id: folderId,
      notes,
      exercises,
    },
  };
}

function payloadKey(title: string, exercises: HevyRoutineExercisePayload[]): string {
  return JSON.stringify({
    title: normalizeTitle(title),
    exercises: exercises.map((e) => ({
      id: e.exercise_template_id,
      sets: e.sets.map((s) => [s.type, s.weight_kg ?? 0, s.reps, s.rep_range?.start ?? null, s.rep_range?.end ?? null]),
    })),
  });
}

function rawRoutineKey(raw: RawRecord): string | null {
  const title = asString(raw.title);
  if (!title || !Array.isArray(raw.exercises)) return null;
  try {
    const exercises = raw.exercises.filter(isRecord).map((rawExercise) => {
      const templateId = asString(rawExercise.exercise_template_id);
      if (!templateId) throw new Error("no template");
      const sets = (Array.isArray(rawExercise.sets) ? rawExercise.sets : [])
        .filter(isRecord)
        .map(normalizeSet);
      return {
        exercise_template_id: templateId,
        superset_id: null,
        rest_seconds: null,
        notes: null,
        sets,
      } satisfies HevyRoutineExercisePayload;
    });
    return payloadKey(title, exercises);
  } catch {
    return null;
  }
}

/** Anti-duplicate: an identical NextRep copy already in the account. */
export function findExistingCopy(
  rawRoutines: RawRecord[],
  payload: HevyRoutineCopyPayload,
): { id: string; title: string } | null {
  const wanted = payloadKey(payload.routine.title, payload.routine.exercises);
  for (const raw of rawRoutines) {
    const id = asString(raw.id);
    const title = asString(raw.title);
    if (!id || !title) continue;
    if (rawRoutineKey(raw) === wanted) return { id, title };
  }
  return null;
}

export function extractRoutineRecord(response: unknown): RawRecord | null {
  if (!isRecord(response)) return null;
  const routine = response.routine;
  if (isRecord(routine)) return routine;
  if (Array.isArray(routine) && routine.length > 0 && isRecord(routine[0])) return routine[0];
  // Some read-back shapes may return the routine at top level.
  if (asString(response.id) && Array.isArray(response.exercises)) return response;
  return null;
}

export function extractRoutineId(response: unknown): string | null {
  const record = extractRoutineRecord(response);
  return record ? (asString(record.id) ?? null) : null;
}

export function verifyReadBack(
  record: RawRecord | null,
  payload: HevyRoutineCopyPayload,
): boolean {
  if (!record) return false;
  return rawRoutineKey(record) === payloadKey(payload.routine.title, payload.routine.exercises);
}
