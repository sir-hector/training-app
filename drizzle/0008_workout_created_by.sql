ALTER TABLE "workouts" ADD COLUMN "created_by" text;--> statement-breakpoint
ALTER TABLE "workouts" ADD CONSTRAINT "workouts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workouts_created_by_idx" ON "workouts" USING btree ("created_by");--> statement-breakpoint
-- Existing workouts were all added by their owner.
UPDATE "workouts" SET "created_by" = "user_id" WHERE "created_by" IS NULL;
