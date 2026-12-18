CREATE TABLE "training_profiles" (
	"user_id" text PRIMARY KEY NOT NULL,
	"profile" jsonb,
	"completed_at" timestamp with time zone,
	"reminder_dismissed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_profiles_completed_has_profile" CHECK ("training_profiles"."completed_at" is null or "training_profiles"."profile" is not null)
);
--> statement-breakpoint
ALTER TABLE "training_profiles" ADD CONSTRAINT "training_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Existing users skip the first-sign-in questionnaire: an incomplete row gets them the calendar reminder instead.
INSERT INTO "training_profiles" ("user_id") SELECT "id" FROM "users" ON CONFLICT DO NOTHING;
