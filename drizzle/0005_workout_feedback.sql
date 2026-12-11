ALTER TABLE "workouts" ADD COLUMN "effort" integer;--> statement-breakpoint
ALTER TABLE "workouts" ADD COLUMN "actual_duration_min" integer;--> statement-breakpoint
ALTER TABLE "workouts" ADD COLUMN "pain" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workouts" ADD COLUMN "pain_location" text;--> statement-breakpoint
ALTER TABLE "workouts" ADD COLUMN "feedback_note" text;--> statement-breakpoint
ALTER TABLE "workouts" ADD CONSTRAINT "workouts_effort_range" CHECK ("workouts"."effort" between 1 and 10);--> statement-breakpoint
ALTER TABLE "workouts" ADD CONSTRAINT "workouts_actual_duration_min_range" CHECK ("workouts"."actual_duration_min" between 1 and 1440);