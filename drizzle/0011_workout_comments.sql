CREATE TABLE "workout_comment_reads" (
	"user_id" text NOT NULL,
	"workout_id" uuid NOT NULL,
	"last_read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workout_comment_reads_user_id_workout_id_pk" PRIMARY KEY("user_id","workout_id")
);
--> statement-breakpoint
CREATE TABLE "workout_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workout_id" uuid NOT NULL,
	"author_id" text,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workout_comments_body_length" CHECK (char_length("workout_comments"."body") between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "workout_comment_reads" ADD CONSTRAINT "workout_comment_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workout_comment_reads" ADD CONSTRAINT "workout_comment_reads_workout_id_workouts_id_fk" FOREIGN KEY ("workout_id") REFERENCES "public"."workouts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workout_comments" ADD CONSTRAINT "workout_comments_workout_id_workouts_id_fk" FOREIGN KEY ("workout_id") REFERENCES "public"."workouts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workout_comments" ADD CONSTRAINT "workout_comments_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workout_comment_reads_workout_id_idx" ON "workout_comment_reads" USING btree ("workout_id");--> statement-breakpoint
CREATE INDEX "workout_comments_workout_id_created_at_idx" ON "workout_comments" USING btree ("workout_id","created_at");--> statement-breakpoint
CREATE INDEX "workout_comments_author_id_idx" ON "workout_comments" USING btree ("author_id");