import { SPORTS, type Sport } from "@/lib/training-profile/schema";
import type { WorkoutStructure } from "@/lib/workout-structure";
import type { PlanDraftProvider } from "./provider";
import type { PlanDraftRequest } from "./request";
import type { DraftReply, DraftSession, DraftWorkoutType } from "./response";

/** A session of each sport, before it's fitted into a day. */
const TEMPLATE: Record<Sport, { type: DraftWorkoutType; minutes: number; notes: string }> = {
  run: { type: "run", minutes: 45, notes: "Easy run at a pace you could chat at." },
  bike: { type: "bike", minutes: 60, notes: "Steady ride, mostly easy." },
  strength: { type: "strength", minutes: 45, notes: "Controlled reps, stop two short of failure." },
  mobility: { type: "mobility", minutes: 20, notes: "Gentle mobility for hips and back." },
};

function structureFor(
  sport: Sport,
  minutes: number,
  request: PlanDraftRequest,
): WorkoutStructure | null {
  switch (sport) {
    case "run":
    case "bike":
      return { kind: "endurance", durationMin: minutes };
    case "strength": {
      const names = request.current.lifts.map((l) => l.name);
      const exercises = (names.length > 0 ? names : ["Squat", "Push-up", "Plank row"]).slice(0, 4);
      return {
        kind: "strength",
        exercises: exercises.map((name) => ({
          name,
          sets: [{ reps: 8 }, { reps: 8 }, { reps: 8 }],
        })),
      };
    }
    case "mobility":
      return null;
  }
}

/**
 * The same small, valid plan for the same request, every time: the
 * profile's sessions spread over its days, one per day before any day gets
 * a second, each cut to fit its day's limit, and a race week that stops
 * before race day. Never leaves the app.
 */
export function fakeDraft(request: PlanDraftRequest): DraftReply {
  const { availability, goal } = request;
  const perDay = availability.twoPerDay ? 2 : 1;
  const sports = SPORTS.flatMap((s) => Array<Sport>(availability.sessions[s]).fill(s));
  const weeks: DraftReply["weeks"] = [];
  for (let week = 1; week <= request.weeks; week++) {
    const raceWeekday = goal.race && week === request.weeks ? goal.race.weekday : 7;
    const days = availability.days.filter((d) => d.weekday < raceWeekday);
    // Slot order: every day once, then every day again.
    const slots = Array.from({ length: perDay }, () => days).flat();
    const placed = sports.slice(0, slots.length).map((sport, i) => ({ sport, day: slots[i] }));
    const sessions: DraftSession[] = placed.map(({ sport, day }) => {
      const onDay = placed.filter((p) => p.day === day).length;
      const cap = day.maxMinutes ? Math.floor(day.maxMinutes / onDay) : TEMPLATE[sport].minutes;
      const minutes = Math.max(5, Math.min(TEMPLATE[sport].minutes, cap));
      return {
        weekday: day.weekday,
        type: TEMPLATE[sport].type,
        durationMin: minutes,
        notes: TEMPLATE[sport].notes,
        structure: structureFor(sport, minutes, request),
      };
    });
    sessions.sort((a, b) => a.weekday - b.weekday);
    weeks.push({ week, sessions });
  }
  return { weeks };
}

/** What runs without an AI key (dev, CI, e2e): `fakeDraft`, nothing sent anywhere. */
export const fakeProvider: PlanDraftProvider = {
  label: "the app's built-in test drafter (no AI key is set, so nothing leaves the app)",
  external: false,
  async generate({ request }) {
    return JSON.stringify(fakeDraft(request));
  },
};
