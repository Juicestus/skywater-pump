CREATE TABLE "sample_profile_export" (
	"dispense_id" bigint PRIMARY KEY NOT NULL,
	"source_filename" text NOT NULL,
	"source_sha256" text NOT NULL,
	"source_metadata" jsonb NOT NULL,
	"file_exported_at" timestamp with time zone,
	"sample_count" integer NOT NULL,
	"source_header_csv" text NOT NULL,
	"trace_csv" text NOT NULL,
	CONSTRAINT "sample_profile_export_sample_count_check" CHECK ("sample_profile_export"."sample_count" > 0)
);
--> statement-breakpoint
-- Preserve existing example exports before removing CSV fields from domain records.
INSERT INTO "sample_profile_export" (
  "dispense_id", "source_filename", "source_sha256", "source_metadata",
  "file_exported_at", "sample_count", "source_header_csv", "trace_csv"
)
SELECT t."dispense_id", d."source_filename", d."source_sha256", d."source_metadata",
  d."file_exported_at", t."sample_count", t."source_header_csv", t."trace_csv"
FROM "dispense_trace" t
JOIN "dispense" d ON d."dispense_id" = t."dispense_id";--> statement-breakpoint
DROP TABLE "dispense_trace";--> statement-breakpoint
ALTER TABLE "dispense" RENAME COLUMN "imported_at" TO "recorded_at";--> statement-breakpoint
ALTER TABLE "sample_profile_export" ADD CONSTRAINT "sample_profile_export_dispense_id_dispense_dispense_id_fk" FOREIGN KEY ("dispense_id") REFERENCES "public"."dispense"("dispense_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispense" DROP COLUMN "source_filename";--> statement-breakpoint
ALTER TABLE "dispense" DROP COLUMN "source_sha256";--> statement-breakpoint
ALTER TABLE "dispense" DROP COLUMN "source_metadata";--> statement-breakpoint
ALTER TABLE "dispense" DROP COLUMN "file_exported_at";
