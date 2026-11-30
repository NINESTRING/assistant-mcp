CREATE TABLE "schedules" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "schedules_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"owner_id" text NOT NULL,
	"title" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"place" text,
	"memo" text,
	"day_before_sent_at" timestamp with time zone,
	"hour_before_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "schedules_owner_id_starts_at_idx" ON "schedules" ("owner_id","starts_at");--> statement-breakpoint
CREATE INDEX "schedules_starts_at_idx" ON "schedules" ("starts_at");