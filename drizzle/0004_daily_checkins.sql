CREATE TABLE "daily_checkins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"date" date NOT NULL,
	"weight_kg" numeric(5, 1),
	"sleep" smallint,
	"energy" smallint,
	"soreness" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_checkins_user_id_date_unique" UNIQUE("user_id","date"),
	CONSTRAINT "daily_checkins_weight_kg_range" CHECK ("daily_checkins"."weight_kg" between 20 and 400),
	CONSTRAINT "daily_checkins_sleep_range" CHECK ("daily_checkins"."sleep" between 1 and 5),
	CONSTRAINT "daily_checkins_energy_range" CHECK ("daily_checkins"."energy" between 1 and 5),
	CONSTRAINT "daily_checkins_soreness_range" CHECK ("daily_checkins"."soreness" between 1 and 5),
	CONSTRAINT "daily_checkins_some_value" CHECK ("daily_checkins"."weight_kg" is not null or "daily_checkins"."sleep" is not null or "daily_checkins"."energy" is not null or "daily_checkins"."soreness" is not null)
);
--> statement-breakpoint
ALTER TABLE "daily_checkins" ADD CONSTRAINT "daily_checkins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;