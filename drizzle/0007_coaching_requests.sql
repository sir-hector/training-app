CREATE TYPE "public"."coaching_request_status" AS ENUM('pending', 'accepted', 'declined', 'cancelled');--> statement-breakpoint
CREATE TABLE "coaching_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" text NOT NULL,
	"trainer_email" text NOT NULL,
	"status" "coaching_request_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "coaching_requests_trainer_email_lowercase" CHECK ("coaching_requests"."trainer_email" = lower("coaching_requests"."trainer_email")),
	CONSTRAINT "coaching_requests_decided_when_not_pending" CHECK (("coaching_requests"."status" = 'pending') = ("coaching_requests"."decided_at" is null))
);
--> statement-breakpoint
ALTER TABLE "coaching_requests" ADD CONSTRAINT "coaching_requests_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "coaching_requests_pending_student_idx" ON "coaching_requests" USING btree ("student_id") WHERE "coaching_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "coaching_requests_trainer_email_idx" ON "coaching_requests" USING btree ("trainer_email");--> statement-breakpoint
CREATE INDEX "coaching_requests_student_id_created_at_idx" ON "coaching_requests" USING btree ("student_id","created_at");