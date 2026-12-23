export type ExerciseStatus =
  | "Sale"
  | "Pilota automatico"
  | "Stallo"
  | "Calo"
  | "Dati insufficienti";

export interface ExerciseSet {
  weightKg: number;
  reps: number;
}

export interface ExerciseSession {
  date: string;
  sets: ExerciseSet[];
}

export interface ExerciseHistory {
  id: string;
  name: string;
  equipment: "machine" | "dumbbell" | "cable" | "barbell" | "bodyweight" | "other";
  /** Smallest real increment available to the user, when known. */
  minIncrementKg?: number;
  /** Sessions in chronological order. */
  sessions: ExerciseSession[];
}

export interface ExerciseMetrics {
  volumeKg: number;
  totalReps: number;
  bestSet: ExerciseSet | null;
  estimatedOneRepMaxKg: number;
  score: number;
}

export interface ExerciseAssessment {
  exerciseId: string;
  name: string;
  status: ExerciseStatus;
  confidence: number;
  evidence: string[];
  latest: ExerciseMetrics;
  previous: ExerciseMetrics | null;
  identicalSessions: number;
  readyToProgress: boolean;
}

export interface RoutineExercise {
  exerciseId: string;
  name: string;
  sets: ExerciseSet[];
}

export interface Routine {
  id: string;
  title: string;
  exercises: RoutineExercise[];
}

export interface RoutineChange {
  id: string;
  exerciseId: string;
  exerciseName: string;
  priority: "primary" | "secondary" | "optional";
  before: ExerciseSet[];
  after: ExerciseSet[];
  rationale: string;
  safetyNote: string;
}

export type ChangeDecision = "approved" | "rejected" | "pending";

const EPSILON = 0.0001;

export function metricsFor(session: ExerciseSession | undefined): ExerciseMetrics {
  if (!session || session.sets.length === 0) {
    return { volumeKg: 0, totalReps: 0, bestSet: null, estimatedOneRepMaxKg: 0, score: 0 };
  }

  const volumeKg = session.sets.reduce((sum, set) => sum + set.weightKg * set.reps, 0);
  const totalReps = session.sets.reduce((sum, set) => sum + set.reps, 0);
  const bestSet = session.sets.reduce((best, set) =>
    estimatedOneRepMax(set) > estimatedOneRepMax(best) ? set : best,
  );
  const estimatedOneRepMaxKg = estimatedOneRepMax(bestSet);

  // Volume is the main comparable signal; best-set strength breaks ties without
  // letting one heavy set hide a large drop in total work.
  const score = volumeKg + estimatedOneRepMaxKg * 2;
  return { volumeKg, totalReps, bestSet, estimatedOneRepMaxKg, score };
}

export function estimatedOneRepMax(set: ExerciseSet): number {
  if (set.weightKg <= 0 || set.reps <= 0) return 0;
  // Epley estimate, used only as a secondary deterministic signal.
  return set.weightKg * (1 + set.reps / 30);
}

function sameSets(a: ExerciseSession, b: ExerciseSession): boolean {
  return (
    a.sets.length === b.sets.length &&
    a.sets.every(
      (set, index) =>
        Math.abs(set.weightKg - b.sets[index].weightKg) < EPSILON && set.reps === b.sets[index].reps,
    )
  );
}

function percentChange(current: number, previous: number): number {
  if (previous === 0) return current === 0 ? 0 : 100;
  return ((current - previous) / previous) * 100;
}

function formatSets(session: ExerciseSession): string {
  if (session.sets.length === 0) return "nessuna serie";
  const weights = [...new Set(session.sets.map((set) => set.weightKg))];
  const reps = session.sets.map((set) => set.reps).join("/");
  return weights.length === 1 ? `${weights[0]} kg × ${reps}` : session.sets.map((set) => `${set.weightKg}×${set.reps}`).join(", ");
}

export function assessExercise(history: ExerciseHistory): ExerciseAssessment {
  const sessions = history.sessions.filter((session) => session.sets.length > 0);
  const latestSession = sessions.at(-1);
  const previousSession = sessions.at(-2);
  const latest = metricsFor(latestSession);
  const previous = previousSession ? metricsFor(previousSession) : null;

  if (!latestSession || !previousSession || !previous) {
    return {
      exerciseId: history.id,
      name: history.name,
      status: "Dati insufficienti",
      confidence: sessions.length === 1 ? 35 : 10,
      evidence: [
        sessions.length === 1
          ? `Una sola esposizione comparabile: ${formatSets(latestSession!)}.`
          : "Nessuna esposizione comparabile disponibile.",
        "NextRep osserva senza proporre progressioni.",
      ],
      latest,
      previous,
      identicalSessions: sessions.length,
      readyToProgress: false,
    };
  }

  let identicalSessions = 1;
  for (let index = sessions.length - 2; index >= 0; index -= 1) {
    if (!sameSets(sessions[index], latestSession)) break;
    identicalSessions += 1;
  }

  const scoreChange = percentChange(latest.score, previous.score);
  const volumeChange = percentChange(latest.volumeKg, previous.volumeKg);
  const repsChange = latest.totalReps - previous.totalReps;
  const recentScores = sessions.slice(-3).map((session) => metricsFor(session).score);
  const recentRange =
    recentScores.length === 3
      ? ((Math.max(...recentScores) - Math.min(...recentScores)) / Math.max(...recentScores)) * 100
      : Number.POSITIVE_INFINITY;

  let status: ExerciseStatus;
  let confidence: number;
  const evidence: string[] = [
    `Ultima: ${formatSets(latestSession)} · volume ${Math.round(latest.volumeKg)} kg.`,
    `Precedente: ${formatSets(previousSession)} · volume ${Math.round(previous.volumeKg)} kg.`,
  ];

  if (identicalSessions >= 2) {
    status = "Pilota automatico";
    confidence = Math.min(95, 78 + identicalSessions * 5);
    evidence.push(`Prestazione identica per ${identicalSessions} esposizioni consecutive: base consolidata.`);
  } else if (scoreChange <= -5 || (scoreChange < -2 && repsChange < 0)) {
    status = "Calo";
    confidence = sessions.length >= 3 ? 82 : 68;
    evidence.push(`Punteggio deterministico ${scoreChange.toFixed(1)}% rispetto alla seduta precedente.`);
  } else if (scoreChange >= 2 || volumeChange >= 3 || repsChange >= 2) {
    status = "Sale";
    confidence = sessions.length >= 3 ? 86 : 72;
    evidence.push(
      `Volume ${volumeChange >= 0 ? "+" : ""}${volumeChange.toFixed(1)}%, ripetizioni ${repsChange >= 0 ? "+" : ""}${repsChange}.`,
    );
  } else if (sessions.length >= 3 && recentRange <= 2) {
    status = "Stallo";
    confidence = 76;
    evidence.push("Tre esposizioni recenti entro il 2% senza consolidare una prestazione identica.");
  } else {
    status = "Stallo";
    confidence = 58;
    evidence.push("Variazione troppo piccola per dichiarare un progresso materiale.");
  }

  return {
    exerciseId: history.id,
    name: history.name,
    status,
    confidence,
    evidence,
    latest,
    previous,
    identicalSessions,
    readyToProgress: status === "Pilota automatico" && confidence >= 75,
  };
}

export function cappedIncrementKg(history: ExerciseHistory, currentLoadKg: number): number {
  const requested = history.minIncrementKg ?? defaultIncrement(history.equipment);
  // Hard safety cap: never propose more than 5% on the changed set in the MVP.
  const cap = Math.max(0.5, currentLoadKg * 0.05);
  return roundToHalf(Math.min(requested, cap));
}

function defaultIncrement(equipment: ExerciseHistory["equipment"]): number {
  switch (equipment) {
    case "dumbbell":
      return 2;
    case "barbell":
      return 2.5;
    case "machine":
    case "cable":
      return 2.5;
    default:
      return 1;
  }
}

function roundToHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

export function proposeChanges(
  histories: ExerciseHistory[],
  routine: Routine,
): RoutineChange[] {
  const assessments = new Map(histories.map((history) => [history.id, assessExercise(history)]));
  const candidates = routine.exercises
    .map((exercise, index) => ({ exercise, index, assessment: assessments.get(exercise.exerciseId) }))
    .filter((item) => item.assessment?.readyToProgress)
    .sort((a, b) => (b.assessment?.confidence ?? 0) - (a.assessment?.confidence ?? 0))
    .slice(0, 3);

  return candidates.map(({ exercise, assessment }, rank) => {
    const history = histories.find((item) => item.id === exercise.exerciseId)!;
    const before = exercise.sets.map((set) => ({ ...set }));
    const after = before.map((set) => ({ ...set }));
    const first = after[0];
    const increment = cappedIncrementKg(history, first.weightKg);
    first.weightKg = roundToHalf(first.weightKg + increment);
    first.reps = Math.max(6, first.reps - 2);

    return {
      id: `change-${exercise.exerciseId}`,
      exerciseId: exercise.exerciseId,
      exerciseName: exercise.name,
      priority: rank === 0 ? "primary" : rank === 1 ? "secondary" : "optional",
      before,
      after,
      rationale: `${assessment!.evidence.at(-1)} NextRep cambia solo la prima serie: +${increment} kg con obiettivo ${first.reps} ripetizioni pulite.`,
      safetyNote: "Incremento limitato al massimo al 5% del carico e applicato a una sola serie.",
    };
  });
}

export function buildRoutineCopy(
  routine: Routine,
  changes: RoutineChange[],
  decisions: Record<string, ChangeDecision>,
): Routine | null {
  const approved = changes.filter((change) => decisions[change.id] === "approved");
  if (approved.length === 0) return null;

  const approvedByExercise = new Map(approved.map((change) => [change.exerciseId, change]));
  return {
    id: `${routine.id}-nextrep-copy`,
    title: `${routine.title} · NextRep`,
    exercises: routine.exercises.map((exercise) => {
      const change = approvedByExercise.get(exercise.exerciseId);
      return {
        exerciseId: exercise.exerciseId,
        name: exercise.name,
        sets: (change ? change.after : exercise.sets).map((set) => ({ ...set })),
      };
    }),
  };
}
