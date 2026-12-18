import { and, asc, eq, gte, inArray, isNull, lte, max } from "drizzle-orm";
import { db } from "@/db";
import { coachingRelationships, dailyCheckins, workouts } from "@/db/schema";
import { coaching, type CoachingRelationshipView } from "@/lib/coaching";
import { nextEventsOfStudents, type NextEvent } from "@/lib/events";
import {
  PAIN_WINDOW_DAYS,
  READINESS_BASELINE_DAYS,
  READINESS_RECENT_COUNT,
  studentFlags,
  type FlagCheckin,
  type FlagWorkout,
  type StudentFlag,
} from "@/lib/student-flags";
import { addDaysIso, lastWeeksRange } from "@/lib/workout-stats";

/** One row of the Students list: the relationship plus what the trainer should know at a glance. */
export type StudentInsight = {
  relationship: CoachingRelationshipView;
  /** Workouts in the current Monday–Sunday week. */
  thisWeek: { done: number; planned: number };
  /** Date ("YYYY-MM-DD") of the most recent done workout, or null. */
  lastDone: string | null;
  flags: StudentFlag[];
  /** The student's next event (today or later), or null. */
  nextEvent: NextEvent | null;
};

/**
 * How far back check-ins are loaded for the readiness flag: the recent
 * check-ins (one per day at most) plus the baseline window before them,
 * with slack for skipped days.
 */
const CHECKIN_LOOKBACK_DAYS = READINESS_BASELINE_DAYS + READINESS_RECENT_COUNT * 2;

/**
 * The Students list data for a trainer, computed from the trainer-safe
 * reads: workouts carry only what the flags and counts need (no notes), and
 * check-ins never include body weight. Every query joins the trainer's
 * **active** relationships, so a student who left mid-request simply drops
 * out; it is one query per kind of data, not one per student.
 */
export async function studentInsights(trainerId: string, today: string): Promise<StudentInsight[]> {
  const relationships = await coaching.studentsOf(trainerId);
  if (relationships.length === 0) return [];
  const ids = relationships.map((r) => r.student.id);

  const week = lastWeeksRange(today, 1);
  const painFrom = addDaysIso(today, -(PAIN_WINDOW_DAYS - 1));
  const workoutsFrom = painFrom < week.from ? painFrom : week.from;
  const checkinsFrom = addDaysIso(today, -CHECKIN_LOOKBACK_DAYS);

  const activeStudent = (studentId: typeof workouts.userId | typeof dailyCheckins.userId) =>
    and(
      eq(coachingRelationships.studentId, studentId),
      eq(coachingRelationships.trainerId, trainerId),
      isNull(coachingRelationships.endedAt),
    );

  const [recentWorkouts, lastDoneRows, recentCheckins, lastCheckinRows, nextEvents] =
    await Promise.all([
      db
        .select({
          userId: workouts.userId,
          date: workouts.date,
          done: workouts.done,
          pain: workouts.pain,
          painLocation: workouts.painLocation,
        })
        .from(workouts)
        .innerJoin(coachingRelationships, activeStudent(workouts.userId))
        .where(
          and(
            inArray(workouts.userId, ids),
            gte(workouts.date, workoutsFrom),
            lte(workouts.date, week.to),
          ),
        ),
      db
        .select({ userId: workouts.userId, date: max(workouts.date) })
        .from(workouts)
        .innerJoin(coachingRelationships, activeStudent(workouts.userId))
        .where(
          and(inArray(workouts.userId, ids), eq(workouts.done, true), lte(workouts.date, today)),
        )
        .groupBy(workouts.userId),
      db
        .select({
          userId: dailyCheckins.userId,
          date: dailyCheckins.date,
          sleep: dailyCheckins.sleep,
          energy: dailyCheckins.energy,
          soreness: dailyCheckins.soreness,
        })
        .from(dailyCheckins)
        .innerJoin(coachingRelationships, activeStudent(dailyCheckins.userId))
        .where(
          and(
            inArray(dailyCheckins.userId, ids),
            gte(dailyCheckins.date, checkinsFrom),
            lte(dailyCheckins.date, today),
          ),
        )
        .orderBy(asc(dailyCheckins.date)),
      db
        .select({ userId: dailyCheckins.userId, date: max(dailyCheckins.date) })
        .from(dailyCheckins)
        .innerJoin(coachingRelationships, activeStudent(dailyCheckins.userId))
        .where(and(inArray(dailyCheckins.userId, ids), lte(dailyCheckins.date, today)))
        .groupBy(dailyCheckins.userId),
      nextEventsOfStudents(trainerId, ids, today),
    ]);

  const workoutsBy = groupBy(recentWorkouts);
  const checkinsBy = groupBy(recentCheckins);
  const lastDoneBy = new Map(lastDoneRows.map((r) => [r.userId, r.date]));
  const lastCheckinBy = new Map(lastCheckinRows.map((r) => [r.userId, r.date]));

  return relationships.map((relationship) => {
    const id = relationship.student.id;
    const ws: (FlagWorkout & { userId: string })[] = workoutsBy.get(id) ?? [];
    const checkins: FlagCheckin[] = [...(checkinsBy.get(id) ?? [])];
    // A last check-in older than the window still counts for "no check-in":
    // it has no scales, so the readiness flag ignores it.
    const lastCheckin = lastCheckinBy.get(id);
    if (lastCheckin && lastCheckin < checkinsFrom) {
      checkins.unshift({ date: lastCheckin, sleep: null, energy: null, soreness: null });
    }
    const inWeek = ws.filter((w) => w.date >= week.from && w.date <= week.to);
    return {
      relationship,
      thisWeek: { done: inWeek.filter((w) => w.done).length, planned: inWeek.length },
      lastDone: lastDoneBy.get(id) ?? null,
      flags: studentFlags({ workouts: ws, checkins }, today),
      nextEvent: nextEvents.get(id) ?? null,
    };
  });
}

function groupBy<T extends { userId: string }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.userId);
    if (list) list.push(row);
    else map.set(row.userId, [row]);
  }
  return map;
}
