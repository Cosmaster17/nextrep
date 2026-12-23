import {
  assessExercise,
  proposeChanges,
  type ExerciseAssessment,
  type ExerciseHistory,
  type ExerciseSet,
  type Routine,
  type RoutineChange,
} from "./engine";
import { routineFingerprint } from "./hevy-routine-copy";

/**
 * Pure normalization of Hevy API payloads into engine inputs.
 * No network, no tokens: safe to import from client components for types.
 * Payloads are treated as unknown and validated defensively field by field.
 */

export interface NormalizedWorkoutExercise {
  exerciseId: string;
  name: string;
  sets: ExerciseSet[];
}

export interface NormalizedWorkout {
  id: string;
  title: string;
  routineId?: string;
  startTime: string;
  endTime?: string;
  exercises: NormalizedWorkoutExercise[];
  totalReps: number;
  totalSets: number;
  volumeKg: number;
}

export interface ImportSummary {
  latestTitle: string;
  latestDateLabel: string;
  reps: number;
  previousReps: number | null;
  volumeKg: number;
  previousVolumeKg: number | null;
  sets: number;
  downCount: number;
  readyCount: number;
  mission: string;
}

export interface HevyImportResult {
  username?: string;
  importedWorkouts: number;
  importedRoutines: number;
  routineSource: "hevy" | "latest-workout" | "none";
  summary: ImportSummary | null;
  assessments: ExerciseAssessment[];
  routine: Routine | null;
  routineFingerprint: string;
  changes: RoutineChange[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function normalizeTitle(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function exerciseIdFor(raw: Record<string, unknown>, title: string): string {
  return asString(raw.exercise_template_id) ?? `title:${normalizeTitle(title)}`;
}

/**
 * A comparable set needs valid reps. Weight may be 0/null for bodyweight work;
 * warmup sets never enter the progression comparison.
 */
export function normalizeSets(rawSets: unknown): ExerciseSet[] {
  if (!Array.isArray(rawSets)) return [];
  const sets: ExerciseSet[] = [];
  for (const raw of rawSets) {
    if (!isRecord(raw)) continue;
    const type = asString(raw.type)?.toLowerCase();
    if (type === "warmup") continue;
    let reps = asFiniteNumber(raw.reps);
    if (reps === undefined && isRecord(raw.rep_range)) {
      reps = asFiniteNumber(raw.rep_range.start);
    }
    if (reps === undefined || reps <= 0) continue;
    const weight = asFiniteNumber(raw.weight_kg);
    sets.push({ weightKg: weight !== undefined && weight > 0 ? weight : 0, reps: Math.round(reps) });
  }
  return sets;
}

function normalizeExercises(rawExercises: unknown): NormalizedWorkoutExercise[] {
  if (!Array.isArray(rawExercises)) return [];
  const byId = new Map<string, NormalizedWorkoutExercise>();
  for (const raw of rawExercises) {
    if (!isRecord(raw)) continue;
    const title = asString(raw.title) ?? "Esercizio";
    const exerciseId = exerciseIdFor(raw, title);
    const sets = normalizeSets(raw.sets);
    if (sets.length === 0) continue;
    const existing = byId.get(exerciseId);
    if (existing) existing.sets.push(...sets);
    else byId.set(exerciseId, { exerciseId, name: title, sets });
  }
  return [...byId.values()];
}

export function normalizeWorkouts(payloads: unknown[]): NormalizedWorkout[] {
  const workouts: NormalizedWorkout[] = [];
  for (const payload of payloads) {
    if (!isRecord(payload) || !Array.isArray(payload.workouts)) continue;
    for (const raw of payload.workouts) {
      if (!isRecord(raw)) continue;
      const startTime = asString(raw.start_time) ?? asString(raw.created_at);
      if (!startTime || Number.isNaN(Date.parse(startTime))) continue;
      const exercises = normalizeExercises(raw.exercises);
      const allSets = exercises.flatMap((exercise) => exercise.sets);
      workouts.push({
        id: asString(raw.id) ?? `${startTime}-${workouts.length}`,
        title: asString(raw.title) ?? "Allenamento",
        routineId: asString(raw.routine_id),
        startTime,
        endTime: asString(raw.end_time),
        exercises,
        totalReps: allSets.reduce((sum, set) => sum + set.reps, 0),
        totalSets: allSets.length,
        volumeKg: allSets.reduce((sum, set) => sum + set.weightKg * set.reps, 0),
      });
    }
  }
  // Chronological order for the engine; API returns newest first.
  return workouts.sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
}

export function normalizeRoutines(payloads: unknown[]): Routine[] {
  const routines: Routine[] = [];
  for (const payload of payloads) {
    if (!isRecord(payload) || !Array.isArray(payload.routines)) continue;
    for (const raw of payload.routines) {
      if (!isRecord(raw)) continue;
      const exercises = normalizeExercises(raw.exercises).map((exercise) => ({
        exerciseId: exercise.exerciseId,
        name: exercise.name,
        sets: exercise.sets,
      }));
      if (exercises.length === 0) continue;
      routines.push({
        id: asString(raw.id) ?? `routine-${routines.length}`,
        title: asString(raw.title) ?? "Routine",
        exercises,
      });
    }
  }
  return routines;
}

function inferEquipment(name: string, sessions: { sets: ExerciseSet[] }[]): ExerciseHistory["equipment"] {
  const title = normalizeTitle(name);
  if (sessions.every((session) => session.sets.every((set) => set.weightKg === 0))) return "bodyweight";
  if (/dumbbell|manubr/.test(title)) return "dumbbell";
  if (/cable|cavo|pulley|lat pulldown/.test(title)) return "cable";
  if (/barbell|bilanciere|squat|deadlift|stacco/.test(title)) return "barbell";
  if (/machine|macchina|press|extension|curl|fly|croci|hack|leg/.test(title)) return "machine";
  return "other";
}

export function buildHistories(workouts: NormalizedWorkout[]): ExerciseHistory[] {
  const byId = new Map<string, ExerciseHistory>();
  for (const workout of workouts) {
    for (const exercise of workout.exercises) {
      let history = byId.get(exercise.exerciseId);
      if (!history) {
        history = { id: exercise.exerciseId, name: exercise.name, equipment: "other", sessions: [] };
        byId.set(exercise.exerciseId, history);
      }
      history.name = exercise.name;
      history.sessions.push({ date: workout.startTime, sets: exercise.sets });
    }
  }
  for (const history of byId.values()) {
    history.equipment = inferEquipment(history.name, history.sessions);
  }
  return [...byId.values()];
}

export function selectRoutine(
  routines: Routine[],
  latest: NormalizedWorkout | undefined,
): { routine: Routine | null; source: HevyImportResult["routineSource"] } {
  if (latest) {
    if (latest.routineId) {
      const byId = routines.find((routine) => routine.id === latest.routineId);
      if (byId) return { routine: byId, source: "hevy" };
    }
    const latestTitle = normalizeTitle(latest.title);
    const byTitle = routines.find((routine) => normalizeTitle(routine.title) === latestTitle);
    if (byTitle) return { routine: byTitle, source: "hevy" };
    if (routines.length > 0) {
      const latestIds = new Set(latest.exercises.map((exercise) => exercise.exerciseId));
      const ranked = routines
        .map((routine) => ({
          routine,
          overlap: routine.exercises.filter((exercise) => latestIds.has(exercise.exerciseId)).length,
        }))
        .sort((a, b) => b.overlap - a.overlap);
      if (ranked[0].overlap > 0) return { routine: ranked[0].routine, source: "hevy" };
    }
    if (latest.exercises.length > 0) {
      return {
        routine: {
          id: `latest-${latest.id}`,
          title: latest.title,
          exercises: latest.exercises.map((exercise) => ({
            exerciseId: exercise.exerciseId,
            name: exercise.name,
            sets: exercise.sets.map((set) => ({ ...set })),
          })),
        },
        source: "latest-workout",
      };
    }
  }
  if (routines.length > 0) return { routine: routines[0], source: "hevy" };
  return { routine: null, source: "none" };
}

const statusRank: Record<ExerciseAssessment["status"], number> = {
  "Pilota automatico": 0,
  Sale: 1,
  Calo: 2,
  Stallo: 3,
  "Dati insufficienti": 4,
};

function dateLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("it-IT", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Rome",
  }).format(date);
}

export function buildImportResult(
  workoutPayloads: unknown[],
  routinePayloads: unknown[],
  username?: string,
): HevyImportResult {
  const workouts = normalizeWorkouts(workoutPayloads);
  const routines = normalizeRoutines(routinePayloads);
  const histories = buildHistories(workouts);
  const latest = workouts.at(-1);
  const { routine, source } = selectRoutine(routines, latest);

  const focusIds = latest
    ? new Set(latest.exercises.map((exercise) => exercise.exerciseId))
    : new Set(histories.map((history) => history.id));
  const assessments = histories
    .filter((history) => focusIds.has(history.id))
    .map(assessExercise)
    .sort(
      (a, b) =>
        statusRank[a.status] - statusRank[b.status] || b.confidence - a.confidence,
    )
    .slice(0, 12);

  const changes = routine ? proposeChanges(histories, routine) : [];

  let summary: ImportSummary | null = null;
  if (latest) {
    const previous = workouts
      .slice(0, -1)
      .reverse()
      .find((workout) => normalizeTitle(workout.title) === normalizeTitle(latest.title));
    const ready = assessments.filter((assessment) => assessment.readyToProgress);
    summary = {
      latestTitle: latest.title,
      latestDateLabel: dateLabel(latest.startTime),
      reps: latest.totalReps,
      previousReps: previous ? previous.totalReps : null,
      volumeKg: Math.round(latest.volumeKg),
      previousVolumeKg: previous ? Math.round(previous.volumeKg) : null,
      sets: latest.totalSets,
      downCount: assessments.filter((assessment) => assessment.status === "Calo").length,
      readyCount: ready.length,
      mission:
        changes.length > 0
          ? `Cambia una sola serie di ${changes[0].exerciseName} alla prossima seduta e verifica l'esito: è la micro-mossa con più evidenza.`
          : ready.length > 0
            ? `${ready[0].name} è consolidato: alla prossima seduta valuta il più piccolo incremento disponibile sulla prima serie.`
            : "Nessuna progressione forzata: consolida la prossima seduta e lascia che NextRep raccolga un'altra esposizione comparabile.",
    };
  }

  return {
    username,
    importedWorkouts: workouts.length,
    importedRoutines: routines.length,
    routineSource: source,
    summary,
    assessments,
    routine,
    routineFingerprint: routineFingerprint(routine, changes),
    changes,
  };
}
