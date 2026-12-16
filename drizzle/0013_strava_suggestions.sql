ALTER TABLE "strava_activities" ADD COLUMN "workout_id" uuid;--> statement-breakpoint
ALTER TABLE "workouts" ADD COLUMN "actual_distance_m" integer;--> statement-breakpoint
ALTER TABLE "strava_activities" ADD CONSTRAINT "strava_activities_workout_id_workouts_id_fk" FOREIGN KEY ("workout_id") REFERENCES "public"."workouts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "strava_activities_workout_id_idx" ON "strava_activities" USING btree ("workout_id");--> statement-breakpoint
ALTER TABLE "workouts" ADD CONSTRAINT "workouts_actual_distance_m_range" CHECK ("workouts"."actual_distance_m" between 0 and 1000000);