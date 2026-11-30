CREATE TABLE "workouts" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "workouts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"owner_id" text NOT NULL,
	"done_on" date NOT NULL,
	"kind" text NOT NULL,
	"distance_m" integer,
	"duration_s" integer,
	"memo" text,
	"dedupe_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workouts_owner_id_dedupe_key_unique" UNIQUE("owner_id","dedupe_key"),
	CONSTRAINT "workouts_running_has_distance_and_duration" CHECK ("kind" <> 'running' or ("distance_m" is not null and "duration_s" is not null)),
	CONSTRAINT "workouts_distance_m_positive" CHECK ("distance_m" > 0),
	CONSTRAINT "workouts_duration_s_positive" CHECK ("duration_s" > 0)
);
--> statement-breakpoint
CREATE INDEX "workouts_owner_id_done_on_idx" ON "workouts" ("owner_id","done_on");