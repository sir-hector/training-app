CREATE TABLE "ai_plan_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"day" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "drafted_by_ai" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "training_profiles" ADD COLUMN "ai_consent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_plan_drafts" ADD CONSTRAINT "ai_plan_drafts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_plan_drafts_user_id_day_idx" ON "ai_plan_drafts" USING btree ("user_id","day");