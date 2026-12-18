import { trainingProfileSchema, type TrainingProfile } from "@/lib/training-profile/schema";

/**
 * A race profile for the AI tests: three days (Tuesday ≤ 60 min, Thursday,
 * Saturday ≤ 120 min), two runs and a strength session a week, linked to an
 * event by id.
 */
export const RACE_PROFILE: TrainingProfile = trainingProfileSchema.parse({
  goal: { kind: "race", eventId: "6f1c2b1e-8c1a-4a57-9a3e-0e6f5a8b9c10", target: "sub-1:50" },
  current: {
    experience: "intermediate",
    running: {
      weeklyKm: 30,
      recentResult: { distance: "10k", timeSeconds: 2950 },
      longestRunKm: 16,
    },
    lifts: [{ name: "Back squat", kg: 80, reps: 5 }],
    limitations: "Left knee niggle on long downhills",
  },
  availability: {
    days: [
      { weekday: 1, maxMinutes: 60 },
      { weekday: 3, maxMinutes: null },
      { weekday: 5, maxMinutes: 120 },
    ],
    sessions: { run: 2, bike: 0, strength: 1, mobility: 0 },
    twoPerDay: false,
    equipment: "gym",
  },
});

/** A strength profile with no race and two sessions a day allowed on two days. */
export const STRENGTH_PROFILE: TrainingProfile = trainingProfileSchema.parse({
  goal: { kind: "strength", eventId: null, target: "100 kg squat" },
  current: { experience: "beginner", running: null, lifts: [], limitations: null },
  availability: {
    days: [
      { weekday: 0, maxMinutes: 30 },
      { weekday: 6, maxMinutes: null },
    ],
    sessions: { run: 0, bike: 1, strength: 2, mobility: 1 },
    twoPerDay: true,
    equipment: "none",
  },
});
