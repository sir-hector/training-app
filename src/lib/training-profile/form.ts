import {
  SECTION_SCHEMAS,
  WEEKDAYS,
  profileFieldErrors,
  trainingProfileSchema,
  type Equipment,
  type ExperienceLevel,
  type GoalKind,
  type RaceDistance,
  type Sport,
  type TrainingProfile,
} from "./schema";

/**
 * The questionnaire's state: what the inputs hold, as typed. Pure helpers
 * turn it into schema input (numbers, nulls) and back, so the client
 * validates each step with the same schema the server saves with.
 */
export type ProfileDraft = {
  goal: { kind: GoalKind | ""; eventId: string; target: string };
  current: {
    experience: ExperienceLevel | "";
    weeklyKm: string;
    resultDistance: RaceDistance | "";
    /** "h:mm:ss" or "mm:ss". */
    resultTime: string;
    longestRunKm: string;
    lifts: { name: string; kg: string; reps: string }[];
    limitations: string;
  };
  availability: {
    /** Indexed by weekday (0 = Monday): whether it's picked, and its max minutes. */
    days: { selected: boolean; maxMinutes: string }[];
    sessions: Record<Sport, number>;
    twoPerDay: boolean;
    equipment: Equipment | "";
  };
};

export type ProfileSection = keyof typeof SECTION_SCHEMAS;

/** "12.5" or "12,5" → 12.5; "" → null; anything else → NaN (the schema rejects it). */
export function parseNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (!/^\d+([.,]\d+)?$/.test(trimmed)) return Number.NaN;
  return Number(trimmed.replace(",", "."));
}

/** "3:59:30" → 14370, "25:30" → 1530; "" → null; anything else → NaN. */
export function parseDuration(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const match = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!match) return Number.NaN;
  const [, h, m, s] = match;
  const minutes = Number(m);
  const seconds = Number(s);
  if (seconds > 59 || (h !== undefined && minutes > 59)) return Number.NaN;
  return Number(h ?? 0) * 3600 + minutes * 60 + seconds;
}

/** 14370 → "3:59:30", 1530 → "25:30". */
export function formatDuration(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

const numberText = (n: number | null) => (n === null ? "" : String(n));

/** An empty questionnaire, or one filled in from a saved profile. */
export function draftFromProfile(profile: TrainingProfile | null): ProfileDraft {
  const days = WEEKDAYS.map(() => ({ selected: false, maxMinutes: "" }));
  for (const d of profile?.availability.days ?? []) {
    days[d.weekday] = { selected: true, maxMinutes: numberText(d.maxMinutes) };
  }
  const running = profile?.current.running ?? null;
  return {
    goal: {
      kind: profile?.goal.kind ?? "",
      eventId: profile?.goal.eventId ?? "",
      target: profile?.goal.target ?? "",
    },
    current: {
      experience: profile?.current.experience ?? "",
      weeklyKm: numberText(running?.weeklyKm ?? null),
      resultDistance: running?.recentResult?.distance ?? "",
      resultTime: running?.recentResult ? formatDuration(running.recentResult.timeSeconds) : "",
      longestRunKm: numberText(running?.longestRunKm ?? null),
      lifts: (profile?.current.lifts ?? []).map((l) => ({
        name: l.name,
        kg: String(l.kg),
        reps: String(l.reps),
      })),
      limitations: profile?.current.limitations ?? "",
    },
    availability: {
      days,
      sessions: profile?.availability.sessions ?? { run: 0, bike: 0, strength: 0, mobility: 0 },
      twoPerDay: profile?.availability.twoPerDay ?? false,
      equipment: profile?.availability.equipment ?? "",
    },
  };
}

/** A lift row the user left completely empty is dropped, not an error. */
const isBlankLift = (l: { name: string; kg: string; reps: string }) =>
  l.name.trim() === "" && l.kg.trim() === "" && l.reps.trim() === "";

/**
 * Schema input for each section. Unanswered choices become `undefined`, so
 * the schema reports them ("Pick a goal") instead of a type error.
 */
export function sectionInput(draft: ProfileDraft, section: ProfileSection): unknown {
  switch (section) {
    case "goal": {
      const { kind, eventId, target } = draft.goal;
      return {
        kind: kind || undefined,
        // The event link only applies to a race.
        eventId: kind === "race" && eventId ? eventId : null,
        target,
      };
    }
    case "current": {
      const c = draft.current;
      const hasResult = c.resultDistance !== "" || c.resultTime.trim() !== "";
      return {
        experience: c.experience || undefined,
        running: {
          weeklyKm: parseNumber(c.weeklyKm),
          recentResult: hasResult
            ? {
                distance: c.resultDistance || undefined,
                timeSeconds: parseDuration(c.resultTime) ?? undefined,
              }
            : null,
          longestRunKm: parseNumber(c.longestRunKm),
        },
        lifts: c.lifts
          .filter((l) => !isBlankLift(l))
          .map((l) => ({ name: l.name, kg: parseNumber(l.kg), reps: parseNumber(l.reps) })),
        limitations: c.limitations,
      };
    }
    case "availability": {
      const a = draft.availability;
      return {
        days: a.days.flatMap((d, weekday) =>
          d.selected ? [{ weekday, maxMinutes: parseNumber(d.maxMinutes) }] : [],
        ),
        sessions: a.sessions,
        twoPerDay: a.twoPerDay,
        equipment: a.equipment || undefined,
      };
    }
  }
}

/** The whole profile's schema input, for the server action. */
export function profileInput(draft: ProfileDraft): unknown {
  return {
    goal: sectionInput(draft, "goal"),
    current: sectionInput(draft, "current"),
    availability: sectionInput(draft, "availability"),
  };
}

/**
 * Validate one step. Errors are keyed by their dotted path from the
 * profile's root ("current.running.weeklyKm"), as `validateProfile` keys them.
 */
export function validateSection(
  draft: ProfileDraft,
  section: ProfileSection,
): Record<string, string> {
  const parsed = SECTION_SCHEMAS[section].safeParse(sectionInput(draft, section));
  if (parsed.success) return {};
  return Object.fromEntries(
    Object.entries(profileFieldErrors(parsed.error)).map(([k, v]) => [
      k ? `${section}.${k}` : section,
      v,
    ]),
  );
}

export type ValidatedProfile =
  { ok: true; profile: TrainingProfile } | { ok: false; fieldErrors: Record<string, string> };

/** Validate whatever the client sent as a whole profile. */
export function validateProfile(input: unknown): ValidatedProfile {
  const parsed = trainingProfileSchema.safeParse(input);
  if (parsed.success) return { ok: true, profile: parsed.data };
  return { ok: false, fieldErrors: profileFieldErrors(parsed.error) };
}
