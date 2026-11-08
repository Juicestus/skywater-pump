ALTER TABLE "dispense" ADD COLUMN "trace_object_uri" text;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "raw_bundle_sha256" text;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "ingested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "sample_count" integer;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "start_of_cycle_sample" integer;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "dispense_end_sample" integer;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "filtration_end_sample" integer;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "fill_end_sample" integer;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "end_of_cycle_sample" integer;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "profile_type" integer;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "encoding" integer;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "slot_id" integer;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "recipe_title" text;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "dispense_volume_setpoint_ul" numeric;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "dispense_volume_measured_ml" numeric;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "confirmation_pct" numeric;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "header_available" boolean;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "reconstructed" boolean;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "newest_cycle_at_collection" bigint;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "cycles_behind" bigint;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "retries" integer;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "failed_chunks" integer;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "decoder_version" integer;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "repairs" jsonb;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "blank_traces" jsonb;--> statement-breakpoint
ALTER TABLE "dispense" ADD COLUMN "problems" jsonb;--> statement-breakpoint
ALTER TABLE "pump" ADD COLUMN "serial_number_from_status" text;--> statement-breakpoint
ALTER TABLE "pump" ADD COLUMN "read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pump" ADD COLUMN "pump_clock_offset_sec" numeric;--> statement-breakpoint
ALTER TABLE "pump" ADD COLUMN "problems" jsonb;--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_sample_count_check" CHECK ("dispense"."sample_count" > 0);--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_bridge_arrays_check" CHECK (jsonb_typeof("dispense"."repairs") = 'array' and jsonb_typeof("dispense"."blank_traces") = 'array' and jsonb_typeof("dispense"."problems") = 'array');--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_raw_hash_check" CHECK ("dispense"."raw_bundle_sha256" ~ '^[a-f0-9]{64}$');--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_start_of_cycle_sample_check" CHECK ("dispense"."start_of_cycle_sample" >= 0 and ("dispense"."sample_count" is null or "dispense"."start_of_cycle_sample" < "dispense"."sample_count"));--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_dispense_end_sample_check" CHECK ("dispense"."dispense_end_sample" >= 0 and ("dispense"."sample_count" is null or "dispense"."dispense_end_sample" < "dispense"."sample_count"));--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_filtration_end_sample_check" CHECK ("dispense"."filtration_end_sample" >= 0 and ("dispense"."sample_count" is null or "dispense"."filtration_end_sample" < "dispense"."sample_count"));--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_fill_end_sample_check" CHECK ("dispense"."fill_end_sample" >= 0 and ("dispense"."sample_count" is null or "dispense"."fill_end_sample" < "dispense"."sample_count"));--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_end_of_cycle_sample_check" CHECK ("dispense"."end_of_cycle_sample" >= 0 and ("dispense"."sample_count" is null or "dispense"."end_of_cycle_sample" < "dispense"."sample_count"));--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_profile_type_check" CHECK ("dispense"."profile_type" >= 0);--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_encoding_check" CHECK ("dispense"."encoding" >= 0);--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_slot_id_check" CHECK ("dispense"."slot_id" >= 0);--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_newest_cycle_at_collection_check" CHECK ("dispense"."newest_cycle_at_collection" >= 0);--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_cycles_behind_check" CHECK ("dispense"."cycles_behind" >= 0);--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_retries_check" CHECK ("dispense"."retries" >= 0);--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_failed_chunks_check" CHECK ("dispense"."failed_chunks" >= 0);--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_decoder_version_check" CHECK ("dispense"."decoder_version" >= 0);--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_dispense_volume_setpoint_ul_check" CHECK ("dispense"."dispense_volume_setpoint_ul" not in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric));--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_dispense_volume_measured_ml_check" CHECK ("dispense"."dispense_volume_measured_ml" not in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric));--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_confirmation_pct_check" CHECK ("dispense"."confirmation_pct" not in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric));--> statement-breakpoint
ALTER TABLE "pump" ADD CONSTRAINT "pump_problems_check" CHECK (jsonb_typeof("pump"."problems") = 'array');--> statement-breakpoint
ALTER TABLE "pump" ADD CONSTRAINT "pump_clock_check" CHECK ("pump"."pump_clock_offset_sec" not in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric));