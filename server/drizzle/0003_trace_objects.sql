-- Samples are externalized and the legacy chunk table is removed by db:migrate
-- only after object writes and verification succeed. Do not drop it here.
CREATE TABLE "dispense_trace_object" (
	"dispense_id" bigint PRIMARY KEY NOT NULL,
	"object_key" text NOT NULL,
	"sha256" text NOT NULL,
	"byte_length" bigint NOT NULL,
	"format_version" integer NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dispense_trace_object_key_check" CHECK ("dispense_trace_object"."object_key" = 'traces/' || "dispense_trace_object"."sha256" || '.json'),
	CONSTRAINT "dispense_trace_object_hash_check" CHECK ("dispense_trace_object"."sha256" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "dispense_trace_object_size_check" CHECK ("dispense_trace_object"."byte_length" > 0),
	CONSTRAINT "dispense_trace_object_version_check" CHECK ("dispense_trace_object"."format_version" = 1)
);
--> statement-breakpoint
ALTER TABLE "dispense_trace_object" ADD CONSTRAINT "dispense_trace_object_dispense_id_dispense_dispense_id_fk" FOREIGN KEY ("dispense_id") REFERENCES "public"."dispense"("dispense_id") ON DELETE cascade ON UPDATE no action;