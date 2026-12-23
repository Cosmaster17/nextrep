import type { ExerciseHistory, Routine } from "./engine";

const s = (weightKg: number, reps: number) => ({ weightKg, reps });

/**
 * Demo data transcribed from the 21 Dec 2026 NextRep verdict.
 * It is intentionally local and static: no Hevy call is made in demo mode.
 */
export const demoHistories: ExerciseHistory[] = [
  {
    id: "hack-squat",
    name: "Hack Squat",
    equipment: "machine",
    minIncrementKg: 2.5,
    sessions: [
      { date: "2026-12-02", sets: [s(50, 10), s(50, 8), s(50, 8)] },
      { date: "2026-12-11", sets: [s(50, 10), s(50, 10), s(50, 10)] },
      { date: "2026-12-21", sets: [s(50, 10), s(50, 10), s(50, 10)] },
    ],
  },
  {
    id: "incline-dumbbell-press",
    name: "Panca Inclinata",
    equipment: "dumbbell",
    minIncrementKg: 2,
    sessions: [
      { date: "2026-12-02", sets: [s(14, 10), s(14, 10), s(14, 10)] },
      { date: "2026-12-11", sets: [s(14, 12), s(14, 12), s(14, 12)] },
      { date: "2026-12-21", sets: [s(14, 12), s(14, 12), s(14, 12)] },
    ],
  },
  {
    id: "leg-extension",
    name: "Leg Extension",
    equipment: "machine",
    sessions: [
      { date: "2026-12-02", sets: [s(36, 12), s(36, 12)] },
      { date: "2026-12-11", sets: [s(36, 12), s(36, 10)] },
      { date: "2026-12-21", sets: [s(36, 13), s(36, 12)] },
    ],
  },
  {
    id: "reverse-fly",
    name: "Croci Inverse",
    equipment: "machine",
    sessions: [
      { date: "2026-12-02", sets: [s(39, 18), s(39, 17)] },
      { date: "2026-12-11", sets: [s(39, 18), s(39, 17)] },
      { date: "2026-12-21", sets: [s(39, 20), s(39, 20)] },
    ],
  },
  {
    id: "dumbbell-curl",
    name: "Curl Bicipiti",
    equipment: "dumbbell",
    sessions: [
      { date: "2026-12-11", sets: [s(12, 10), s(10, 10)] },
      { date: "2026-12-21", sets: [s(12, 13), s(10, 10)] },
    ],
  },
  {
    id: "seated-cable-row",
    name: "Rematore al Cavo",
    equipment: "cable",
    minIncrementKg: 2.5,
    sessions: [
      { date: "2026-12-02", sets: [s(45, 12), s(45, 12), s(45, 12)] },
      { date: "2026-12-11", sets: [s(45, 12), s(45, 11), s(45, 11)] },
      { date: "2026-12-21", sets: [s(45, 12), s(45, 12), s(45, 12)] },
    ],
  },
];

export const demoRoutine: Routine = {
  id: "demo-b-full-body",
  title: "B | Full Body – Ipertrofia",
  exercises: demoHistories.map((history) => ({
    exerciseId: history.id,
    name: history.name,
    sets: history.sessions.at(-1)!.sets.map((set) => ({ ...set })),
  })),
};

export const demoSummary = {
  title: "B | Full Body – Ipertrofia",
  dateLabel: "21 dicembre 2026 · 53 minuti",
  reps: 190,
  previousReps: 177,
  volumeKg: 6340,
  previousVolumeKg: 5931,
  sets: 15,
  mission: "Trasforma uno stallo in progresso: cambia una sola serie di Hack Squat e verifica l’esito alla prossima seduta B.",
};
