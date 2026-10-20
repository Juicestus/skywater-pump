CREATE TABLE "reference_profile" (
	"reference_id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "reference_profile_reference_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"chemical" text NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reference_profile_name_check" CHECK (length(trim("reference_profile"."name")) between 1 and 120),
	CONSTRAINT "reference_profile_chemical_check" CHECK (length(trim("reference_profile"."chemical")) between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "reference_version" (
	"version_id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "reference_version_version_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"reference_id" bigint NOT NULL,
	"version_number" integer NOT NULL,
	"notes" text,
	"source_dispense_id" bigint NOT NULL,
	"source" jsonb NOT NULL,
	"channels" jsonb NOT NULL,
	"object_key" text NOT NULL,
	"sha256" text NOT NULL,
	"byte_length" bigint NOT NULL,
	"format_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reference_version_number_check" CHECK ("reference_version"."version_number" > 0),
	CONSTRAINT "reference_version_object_check" CHECK ("reference_version"."object_key" = 'traces/' || "reference_version"."sha256" || '.json'
    and "reference_version"."sha256" ~ '^[a-f0-9]{64}$' and "reference_version"."byte_length" > 0 and "reference_version"."format_version" = 1),
	CONSTRAINT "reference_version_channels_check" CHECK (jsonb_typeof("reference_version"."channels") = 'array' and jsonb_array_length("reference_version"."channels") > 0),
	CONSTRAINT "reference_version_source_check" CHECK (coalesce("reference_version"."source"->>'kind' = 'dispense'
    and "reference_version"."source"->>'dispenseId' = "reference_version"."source_dispense_id"::text, false))
);
--> statement-breakpoint
ALTER TABLE "reference_version" ADD CONSTRAINT "reference_version_reference_id_reference_profile_reference_id_fk" FOREIGN KEY ("reference_id") REFERENCES "public"."reference_profile"("reference_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference_version" ADD CONSTRAINT "reference_version_source_dispense_id_dispense_dispense_id_fk" FOREIGN KEY ("source_dispense_id") REFERENCES "public"."dispense"("dispense_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reference_profile_chemical_idx" ON "reference_profile" USING btree ("chemical","reference_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reference_version_number_idx" ON "reference_version" USING btree ("reference_id","version_number");