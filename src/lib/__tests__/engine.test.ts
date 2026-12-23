import assert from "node:assert/strict";
import test from "node:test";
import {
  assessExercise,
  buildRoutineCopy,
  cappedIncrementKg,
  proposeChanges,
  type ExerciseHistory,
  type Routine,
} from "../engine";
import { demoHistories, demoRoutine } from "../demo-data";

const history = (sessions: ExerciseHistory["sessions"]): ExerciseHistory => ({
  id: "test-exercise",
  name: "Test Exercise",
  equipment: "machine",
  minIncrementKg: 10,
  sessions,
});
const set = (weightKg: number, reps: number) => ({ weightKg, reps });

test("classifies a material improvement as Sale", () => {
  const result = assessExercise(
    history([
      { date: "2026-01-01", sets: [set(50, 8), set(50, 8)] },
      { date: "2026-01-08", sets: [set(50, 10), set(50, 10)] },
    ]),
  );
  assert.equal(result.status, "Sale");
});

test("classifies repeated identical work as Pilota automatico", () => {
  const result = assessExercise(
    history([
      { date: "2026-01-01", sets: [set(50, 8), set(50, 8)] },
      { date: "2026-01-08", sets: [set(50, 10), set(50, 10)] },
      { date: "2026-01-15", sets: [set(50, 10), set(50, 10)] },
    ]),
  );
  assert.equal(result.status, "Pilota automatico");
  assert.equal(result.readyToProgress, true);
});

test("classifies flat non-identical attempts as Stallo", () => {
  const result = assessExercise(
    history([
      { date: "2026-01-01", sets: [set(50, 10), set(50, 9)] },
      { date: "2026-01-08", sets: [set(50, 9), set(50, 10)] },
      { date: "2026-01-15", sets: [set(50, 10), set(50, 9)] },
    ]),
  );
  assert.equal(result.status, "Stallo");
});

test("classifies a clear regression as Calo", () => {
  const result = assessExercise(
    history([
      { date: "2026-01-01", sets: [set(50, 12), set(50, 12)] },
      { date: "2026-01-08", sets: [set(50, 8), set(50, 7)] },
    ]),
  );
  assert.equal(result.status, "Calo");
});

test("does not invent certainty with one session", () => {
  const result = assessExercise(history([{ date: "2026-01-01", sets: [set(50, 10)] }]));
  assert.equal(result.status, "Dati insufficienti");
  assert.equal(result.readyToProgress, false);
});

test("caps increments at five percent of the changed set load", () => {
  assert.equal(cappedIncrementKg(history([]), 50), 2.5);
  assert.equal(cappedIncrementKg({ ...history([]), minIncrementKg: 1 }, 50), 1);
});

test("demo verdict produces bounded first-set changes only", () => {
  const changes = proposeChanges(demoHistories, demoRoutine);
  assert.deepEqual(
    changes.map((change) => change.exerciseName),
    ["Hack Squat", "Panca Inclinata"],
  );
  for (const change of changes) {
    assert.equal(change.after[1].weightKg, change.before[1].weightKg);
    assert.ok(change.after[0].weightKg - change.before[0].weightKg <= change.before[0].weightKg * 0.05);
    assert.equal(change.after[0].reps, change.before[0].reps - 2);
  }
});

test("routine copy is created only from approved changes and original is untouched", () => {
  const routine: Routine = structuredClone(demoRoutine);
  const changes = proposeChanges(demoHistories, routine);
  assert.equal(buildRoutineCopy(routine, changes, {}), null);

  const copy = buildRoutineCopy(routine, changes, { [changes[0].id]: "approved" });
  assert.ok(copy);
  assert.match(copy.title, /NextRep/);
  assert.equal(copy.exercises[0].sets[0].weightKg, changes[0].after[0].weightKg);
  assert.equal(copy.exercises[1].sets[0].weightKg, routine.exercises[1].sets[0].weightKg);
  assert.equal(routine.exercises[0].sets[0].weightKg, 50);
});
