import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { AdapterAccountType } from "next-auth/adapters";
import { COMMENT_BODY_MAX_LENGTH } from "@/lib/comments/body";
import { EVENT_DISTANCE_M, EVENT_KINDS, EVENT_NAME_MAX_LENGTH } from "@/lib/events/kinds";
import { PLAN_MAX_WEEKS } from "@/lib/plan-dates";
import type { TrainingProfile } from "@/lib/training-profile/schema";
import { FEEDBACK_LIMITS } from "@/lib/workout-feedback";
import type { WorkoutStructure } from "@/lib/workout-structure";
import { WORKOUT_TYPES } from "@/lib/workout-types";

// Auth.js tables. Shape follows the Drizzle adapter's expected schema:
// https://authjs.dev/getting-started/adapters/drizzle

export const users = pgTable("users", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name"),
  email: text("email").unique(),
  emailVerified: timestamp("email_verified", { mode: "date" }),
  image: text("image"),
});

export const accounts = pgTable(
  "accounts",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<AdapterAccountType>().notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (account) => [primaryKey({ columns: [account.provider, account.providerAccountId] })],
);

export const sessions = pgTable("sessions", {
  sessionToken: text("session_token").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { mode: "date" }).notNull(),
});

export const verificationTokens = pgTable(
  "verification_tokens",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { mode: "date" }).notNull(),
  },
  (vt) => [primaryKey({ columns: [vt.identifier, vt.token] })],
);

export const authenticators = pgTable(
  "authenticators",
  {
    credentialID: text("credential_id").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    providerAccountId: text("provider_account_id").notNull(),
    credentialPublicKey: text("credential_public_key").notNull(),
    counter: integer("counter").notNull(),
    credentialDeviceType: text("credential_device_type").notNull(),
    credentialBackedUp: boolean("credential_backed_up").notNull(),
    transports: text("transports"),
  },
  (authenticator) => [primaryKey({ columns: [authenticator.userId, authenticator.credentialID] })],
);

// ---------------------------------------------------------------------------
// App tables
// ---------------------------------------------------------------------------

export const workoutTypeEnum = pgEnum("workout_type", WORKOUT_TYPES);

export const workouts = pgTable(
  "workouts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /**
     * Who added the workout: the owner, or their trainer for an assigned
     * workout (see ADR 0001). Null once that user is deleted.
     */
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    /** Day precision, stored as a DATE; read/written as "YYYY-MM-DD". */
    date: date("date", { mode: "string" }).notNull(),
    type: workoutTypeEnum("type").notNull(),
    notes: text("notes"),
    /** Optional sets/reps, intervals or distance targets; validated by `workout-structure`. */
    structure: jsonb("structure").$type<WorkoutStructure>(),
    done: boolean("done").notNull().default(false),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
    // Workout feedback (see `workout-feedback`): optional, only meaningful on
    // done workouts, kept when a workout is un-marked done.
    /** How hard it felt, 1 (very easy) – 10 (maximal). */
    effort: integer("effort"),
    /** How long it actually took, in minutes. */
    actualDurationMin: integer("actual_duration_min"),
    /** How far it went, in metres; entered in km, or taken from a Strava suggestion. */
    actualDistanceM: integer("actual_distance_m"),
    pain: boolean("pain").notNull().default(false),
    painLocation: text("pain_location"),
    feedbackNote: text("feedback_note"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("workouts_user_id_date_idx").on(t.userId, t.date),
    index("workouts_created_by_idx").on(t.createdBy),
    check(
      "workouts_effort_range",
      sql`${t.effort} between ${sql.raw(String(FEEDBACK_LIMITS.effort.min))} and ${sql.raw(String(FEEDBACK_LIMITS.effort.max))}`,
    ),
    check(
      "workouts_actual_duration_min_range",
      sql`${t.actualDurationMin} between ${sql.raw(String(FEEDBACK_LIMITS.durationMin.min))} and ${sql.raw(String(FEEDBACK_LIMITS.durationMin.max))}`,
    ),
    check(
      "workouts_actual_distance_m_range",
      sql`${t.actualDistanceM} between ${sql.raw(String(FEEDBACK_LIMITS.distanceM.min))} and ${sql.raw(String(FEEDBACK_LIMITS.distanceM.max))}`,
    ),
  ],
);

export type Workout = typeof workouts.$inferSelect;
export type NewWorkout = typeof workouts.$inferInsert;

// ---------------------------------------------------------------------------
// Plan templates: reusable multi-week programs, stamped onto the calendar.
// ---------------------------------------------------------------------------

export { PLAN_MAX_WEEKS };

export const plans = pgTable(
  "plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Length of the program, 1–26 weeks. */
    weeks: integer("weeks").notNull(),
    /** Drafted by AI from the owner's training profile (`lib/plan-drafts`); shown as a note in the editor. */
    draftedByAi: boolean("drafted_by_ai").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("plans_user_id_idx").on(t.userId),
    check("plans_weeks_range", sql`${t.weeks} between 1 and ${sql.raw(String(PLAN_MAX_WEEKS))}`),
  ],
);

export const planDays = pgTable(
  "plan_days",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    /** 0-based week of the plan. */
    weekIndex: integer("week_index").notNull(),
    /** 0 = Monday … 6 = Sunday. */
    dayOfWeek: integer("day_of_week").notNull(),
    type: workoutTypeEnum("type").notNull(),
    notes: text("notes"),
    /** Same shape as `workouts.structure`; validated by `workout-structure`. */
    structure: jsonb("structure").$type<WorkoutStructure>(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    // Not unique: a plan day can hold several workouts.
    index("plan_days_plan_week_day_idx").on(t.planId, t.weekIndex, t.dayOfWeek),
    check(
      "plan_days_week_index_range",
      sql`${t.weekIndex} between 0 and ${sql.raw(String(PLAN_MAX_WEEKS - 1))}`,
    ),
    check("plan_days_day_of_week_range", sql`${t.dayOfWeek} between 0 and 6`),
  ],
);

export type Plan = typeof plans.$inferSelect;
export type PlanDay = typeof planDays.$inferSelect;

// ---------------------------------------------------------------------------
// Daily check-ins: a user's once-a-day report on their body (see CONTEXT.md).
// ---------------------------------------------------------------------------

export const CHECKIN_WEIGHT_MIN_KG = 20;
export const CHECKIN_WEIGHT_MAX_KG = 400;

export const dailyCheckins = pgTable(
  "daily_checkins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Day precision, stored as a DATE; read/written as "YYYY-MM-DD". */
    date: date("date", { mode: "string" }).notNull(),
    /** Body weight, one decimal, 20–400. */
    weightKg: numeric("weight_kg", { precision: 5, scale: 1, mode: "number" }),
    /** 1 (poor) … 5 (great). */
    sleep: smallint("sleep"),
    /** 1 (drained) … 5 (great). */
    energy: smallint("energy"),
    /** 1 (none) … 5 (very sore). */
    soreness: smallint("soreness"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    // One check-in per user per day; also the lookup index for a date range.
    unique("daily_checkins_user_id_date_unique").on(t.userId, t.date),
    check(
      "daily_checkins_weight_kg_range",
      sql`${t.weightKg} between ${sql.raw(String(CHECKIN_WEIGHT_MIN_KG))} and ${sql.raw(String(CHECKIN_WEIGHT_MAX_KG))}`,
    ),
    check("daily_checkins_sleep_range", sql`${t.sleep} between 1 and 5`),
    check("daily_checkins_energy_range", sql`${t.energy} between 1 and 5`),
    check("daily_checkins_soreness_range", sql`${t.soreness} between 1 and 5`),
    // An empty check-in is meaningless; the form rejects it too.
    check(
      "daily_checkins_some_value",
      sql`${t.weightKg} is not null or ${t.sleep} is not null or ${t.energy} is not null or ${t.soreness} is not null`,
    ),
  ],
);

export type DailyCheckin = typeof dailyCheckins.$inferSelect;
export type NewDailyCheckin = typeof dailyCheckins.$inferInsert;

// ---------------------------------------------------------------------------
// Coaching: a user (the trainer) coaches another user (the student). See
// CONTEXT.md and docs/adr/0001-coaching-relationships.md.
// ---------------------------------------------------------------------------

export const coachingRelationships = pgTable(
  "coaching_relationships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trainerId: text("trainer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    studentId: text("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    /** Null while the relationship is active; ended ones are kept as history. */
    endedAt: timestamp("ended_at", { withTimezone: true, mode: "date" }),
    /**
     * Whether the student lets this trainer see their body weight. Off by
     * default; only the student can turn it on (see ADR 0001).
     */
    shareWeight: boolean("share_weight").notNull().default(false),
  },
  (t) => [
    // A student has at most one active trainer.
    uniqueIndex("coaching_relationships_active_student_idx")
      .on(t.studentId)
      .where(sql`${t.endedAt} is null`),
    index("coaching_relationships_trainer_id_idx").on(t.trainerId),
    check("coaching_relationships_not_self", sql`${t.trainerId} <> ${t.studentId}`),
  ],
);

export const coachingInvites = pgTable(
  "coaching_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trainerId: text("trainer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** SHA-256 of the token; the token itself is only ever in the link. */
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true, mode: "date" }),
    usedBy: text("used_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("coaching_invites_trainer_id_idx").on(t.trainerId)],
);

export type CoachingRelationship = typeof coachingRelationships.$inferSelect;
export type CoachingInvite = typeof coachingInvites.$inferSelect;

export const COACHING_REQUEST_STATUSES = ["pending", "accepted", "declined", "cancelled"] as const;
export type CoachingRequestStatus = (typeof COACHING_REQUEST_STATUSES)[number];
export const coachingRequestStatusEnum = pgEnum(
  "coaching_request_status",
  COACHING_REQUEST_STATUSES,
);

/**
 * A coaching request: a user asks someone, by email address, to become their
 * trainer. The addressee is matched by email at view time, so a request to a
 * not-yet-registered address shows up once that person signs in with it.
 */
export const coachingRequests = pgTable(
  "coaching_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studentId: text("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Always lowercased; compared with `lower(users.email)`. */
    trainerEmail: text("trainer_email").notNull(),
    status: coachingRequestStatusEnum("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    /** When it was accepted, declined or cancelled; null while pending. */
    decidedAt: timestamp("decided_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    // A student has at most one pending request.
    uniqueIndex("coaching_requests_pending_student_idx")
      .on(t.studentId)
      .where(sql`${t.status} = 'pending'`),
    index("coaching_requests_trainer_email_idx").on(t.trainerEmail),
    // The rolling 24 h rate limit counts a student's requests by creation time.
    index("coaching_requests_student_id_created_at_idx").on(t.studentId, t.createdAt),
    check(
      "coaching_requests_trainer_email_lowercase",
      sql`${t.trainerEmail} = lower(${t.trainerEmail})`,
    ),
    check(
      "coaching_requests_decided_when_not_pending",
      sql`(${t.status} = 'pending') = (${t.decidedAt} is null)`,
    ),
  ],
);

export type CoachingRequest = typeof coachingRequests.$inferSelect;

// ---------------------------------------------------------------------------
// Calendar feeds: one private iCal subscription URL per user, for their own
// calendar only. The token is a bearer secret carried only in the URL; the
// database keeps its SHA-256, like invite links.
// ---------------------------------------------------------------------------

export const calendarFeeds = pgTable("calendar_feeds", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** SHA-256 of the token; the token itself is only ever in the feed URL. */
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export type CalendarFeed = typeof calendarFeeds.$inferSelect;

// ---------------------------------------------------------------------------
// Workout comments: a short thread on one workout between its owner and
// their trainer (see CONTEXT.md). Access goes through `lib/calendar`.
// ---------------------------------------------------------------------------

export const workoutComments = pgTable(
  "workout_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workoutId: uuid("workout_id")
      .notNull()
      .references(() => workouts.id, { onDelete: "cascade" }),
    /** Null once the author's account is deleted: the comment stays, as "Former user". */
    authorId: text("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    // The thread, oldest first, and the month's per-workout counts.
    index("workout_comments_workout_id_created_at_idx").on(t.workoutId, t.createdAt),
    index("workout_comments_author_id_idx").on(t.authorId),
    check(
      "workout_comments_body_length",
      sql`char_length(${t.body}) between 1 and ${sql.raw(String(COMMENT_BODY_MAX_LENGTH))}`,
    ),
  ],
);

/**
 * When a user last opened a workout's comments, for the unread dot: a
 * comment by someone else newer than this is unread.
 */
export const workoutCommentReads = pgTable(
  "workout_comment_reads",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workoutId: uuid("workout_id")
      .notNull()
      .references(() => workouts.id, { onDelete: "cascade" }),
    lastReadAt: timestamp("last_read_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.workoutId] }),
    index("workout_comment_reads_workout_id_idx").on(t.workoutId),
  ],
);

export type WorkoutCommentRow = typeof workoutComments.$inferSelect;

// ---------------------------------------------------------------------------
// Strava: a user's link to their Strava account and the activities imported
// from it. Strava's API agreement allows showing this data only to the user
// who connected, so nothing a trainer reads may touch these tables (see
// CONTEXT.md, "Strava activity").
// ---------------------------------------------------------------------------

export const stravaConnections = pgTable("strava_connections", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** Strava's athlete id; one Strava account links to at most one user. */
  athleteId: bigint("athlete_id", { mode: "number" }).notNull().unique(),
  athleteName: text("athlete_name").notNull(),
  /** AES-256-GCM ciphertext (see `lib/strava/crypto`); never stored in the clear. */
  accessToken: text("access_token").notNull(),
  /** AES-256-GCM ciphertext, like `accessToken`. */
  refreshToken: text("refresh_token").notNull(),
  /** When the access token expires. */
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  /** The scopes the athlete granted, comma-separated as Strava returns them. */
  scope: text("scope").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const stravaActivities = pgTable(
  "strava_activities",
  {
    /** Strava's activity id. */
    id: bigint("id", { mode: "number" }).primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The day it started, in the athlete's local time; "YYYY-MM-DD". */
    startDateLocal: date("start_date_local", { mode: "string" }).notNull(),
    /** Strava's `sport_type`, e.g. "Run", "TrailRun", "Ride". */
    sportType: text("sport_type").notNull(),
    name: text("name").notNull(),
    distanceM: integer("distance_m").notNull(),
    movingTimeS: integer("moving_time_s").notNull(),
    elapsedTimeS: integer("elapsed_time_s").notNull(),
    /**
     * The workout the user confirmed this activity as ("Use this", or "Add
     * as done workout"), so it is never suggested again. One activity per
     * workout; null again if the workout is deleted.
     */
    workoutId: uuid("workout_id").references(() => workouts.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("strava_activities_user_id_start_date_local_idx").on(t.userId, t.startDateLocal),
    uniqueIndex("strava_activities_workout_id_idx").on(t.workoutId),
  ],
);

export type StravaConnection = typeof stravaConnections.$inferSelect;
export type StravaActivity = typeof stravaActivities.$inferSelect;

// ---------------------------------------------------------------------------
// Events: a race, test or other date a user trains for, shown on their
// calendar with a countdown (see CONTEXT.md). Not a workout: never done, no
// feedback, not in stats. Only the owner writes them; their trainer reads
// them. Access goes through `lib/events`.
// ---------------------------------------------------------------------------

export const eventKindEnum = pgEnum("event_kind", EVENT_KINDS);

export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Day precision, stored as a DATE; read/written as "YYYY-MM-DD". */
    date: date("date", { mode: "string" }).notNull(),
    name: text("name").notNull(),
    kind: eventKindEnum("kind").notNull(),
    /** A race's distance in metres (entered in km); null for every other kind. */
    distanceM: integer("distance_m"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("events_user_id_date_idx").on(t.userId, t.date),
    check(
      "events_name_length",
      sql`char_length(${t.name}) between 1 and ${sql.raw(String(EVENT_NAME_MAX_LENGTH))}`,
    ),
    check(
      "events_distance_m_race_only",
      sql`${t.distanceM} is null or (${t.kind} = 'race' and ${t.distanceM} between ${sql.raw(String(EVENT_DISTANCE_M.min))} and ${sql.raw(String(EVENT_DISTANCE_M.max))})`,
    ),
  ],
);

export type CalendarEvent = typeof events.$inferSelect;

// ---------------------------------------------------------------------------
// Training profiles: each user's goal, current state and weekly availability
// (see CONTEXT.md, "Training profile"). One row per user, created when they
// first finish or skip the questionnaire. Only the owner writes it; their
// active trainer reads it. Access goes through `lib/training-profile`.
// ---------------------------------------------------------------------------

export const trainingProfiles = pgTable(
  "training_profiles",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    /**
     * The answers, validated by `trainingProfileSchema` on the way in and
     * out; null until the questionnaire is first finished.
     */
    profile: jsonb("profile").$type<TrainingProfile>(),
    /** When the questionnaire was first finished; null while it's incomplete. */
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
    /** When the user closed the calendar's "Tell us about your training" reminder. */
    reminderDismissedAt: timestamp("reminder_dismissed_at", { withTimezone: true, mode: "date" }),
    /**
     * When the user agreed to send their training data to the AI provider to
     * draft plans; null until they do. Asked once, before the first draft.
     */
    aiConsentAt: timestamp("ai_consent_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check(
      "training_profiles_completed_has_profile",
      sql`${t.completedAt} is null or ${t.profile} is not null`,
    ),
  ],
);

export type TrainingProfileRow = typeof trainingProfiles.$inferSelect;

// ---------------------------------------------------------------------------
// AI plan drafts: one row per draft a user started, so `lib/plan-drafts` can
// hold each user to a few drafts a day (their own calendar day). Only a count;
// the plan it made is an ordinary plan with `drafted_by_ai`.
// ---------------------------------------------------------------------------

export const aiPlanDrafts = pgTable(
  "ai_plan_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The user's date when they started it, "YYYY-MM-DD". */
    day: date("day", { mode: "string" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("ai_plan_drafts_user_id_day_idx").on(t.userId, t.day)],
);
