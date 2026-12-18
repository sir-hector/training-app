CREATE TYPE "public"."event_kind" AS ENUM('race', 'test', 'other');--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"date" date NOT NULL,
	"name" text NOT NULL,
	"kind" "event_kind" NOT NULL,
	"distance_m" integer,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_name_length" CHECK (char_length("events"."name") between 1 and 80),
	CONSTRAINT "events_distance_m_race_only" CHECK ("events"."distance_m" is null or ("events"."kind" = 'race' and "events"."distance_m" between 1 and 1000000))
);
--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "events_user_id_date_idx" ON "events" USING btree ("user_id","date");