CREATE TABLE "alarm_event" (
	"alarm_event_id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "alarm_event_alarm_event_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"pump_id" bigint NOT NULL,
	"alarm_number" bigint NOT NULL,
	"record_number" bigint,
	"cycle_number" bigint,
	"occurred_at" timestamp with time zone NOT NULL,
	"alarm_code" integer NOT NULL,
	"severity_code" integer NOT NULL,
	"alarm_data" bigint,
	CONSTRAINT "alarm_event_severity_check" CHECK ("alarm_event"."severity_code" between 0 and 4)
);
--> statement-breakpoint
CREATE TABLE "dispense_trace" (
	"dispense_id" bigint PRIMARY KEY NOT NULL,
	"sample_count" integer NOT NULL,
	"source_header_csv" text NOT NULL,
	"trace_csv" text NOT NULL,
	CONSTRAINT "dispense_trace_sample_count_check" CHECK ("dispense_trace"."sample_count" > 0)
);
--> statement-breakpoint
CREATE TABLE "dispense" (
	"dispense_id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "dispense_dispense_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"pump_id" bigint NOT NULL,
	"cycle_number" bigint NOT NULL,
	"triggered_at" timestamp with time zone NOT NULL,
	"recipe_number" integer,
	"job_info" text,
	"reference_cycle_number" bigint,
	"firmware_version" text,
	"sample_interval_ms" integer,
	"prefill_time_s" numeric,
	"cycle_start_s" numeric,
	"dispense_end_s" numeric,
	"filtration_end_s" numeric,
	"cycle_end_s" numeric,
	"fill_end_s" numeric,
	"source_filename" text,
	"source_sha256" text,
	"source_metadata" jsonb,
	"file_exported_at" timestamp with time zone,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ready_pressure_psi" numeric,
	"ready_correction_ml" numeric,
	"pressure_match_pct" numeric,
	"flow_match_pct" numeric,
	"max_dispense_pressure_psi" numeric,
	"avg_dispense_pressure_psi" numeric,
	"cutoff_pressure_psi" numeric,
	"avg_dispense_rate_ml_s" numeric,
	"dispensed_motor_volume_ml" numeric,
	"air_detect_volume_ml" numeric,
	"dispensed_flow_volume_ml" numeric,
	"avg_filtration_delta_psi" numeric,
	"max_upstream_pressure_psi" numeric,
	"vent_duration_s" numeric,
	"min_fill_pressure_psi" numeric,
	"avg_fill_rate_ml_s" numeric,
	"fill_duration_s" numeric,
	"cycle_duration_s" numeric,
	"max_pressure_time_ms" numeric,
	"mini_pressure_match_pct" numeric,
	"ref_ready_pressure_psi" numeric,
	"ref_ready_correction_ml" numeric,
	"ref_pressure_match_pct" numeric,
	"ref_flow_match_pct" numeric,
	"ref_max_dispense_pressure_psi" numeric,
	"ref_avg_dispense_pressure_psi" numeric,
	"ref_cutoff_pressure_psi" numeric,
	"ref_avg_dispense_rate_ml_s" numeric,
	"ref_dispensed_motor_volume_ml" numeric,
	"ref_air_detect_volume_ml" numeric,
	"ref_dispensed_flow_volume_ml" numeric,
	"ref_avg_filtration_delta_psi" numeric,
	"ref_max_upstream_pressure_psi" numeric,
	"ref_vent_duration_s" numeric,
	"ref_min_fill_pressure_psi" numeric,
	"ref_avg_fill_rate_ml_s" numeric,
	"ref_fill_duration_s" numeric,
	"ref_cycle_duration_s" numeric,
	"ref_max_pressure_time_ms" numeric,
	"ref_mini_pressure_match_pct" numeric,
	CONSTRAINT "dispense_sample_interval_check" CHECK ("dispense"."sample_interval_ms" > 0)
);
--> statement-breakpoint
CREATE TABLE "pump_status" (
	"status_id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "pump_status_status_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"pump_id" bigint NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"status_code" integer,
	"last_dispense_cycle" bigint,
	"last_confirmation_pct" numeric,
	"uncleared_alarm_count" integer,
	"dispense_pressure_psi" numeric,
	"fill_pressure_psi" numeric,
	"n2_supply_psi" numeric,
	"vacuum_supply_psi" numeric,
	"fluid_viscosity_cp" numeric,
	"ready_pressure_setpoint_psi" numeric,
	"filtration_setpoint_psi" numeric,
	"is_online" boolean
);
--> statement-breakpoint
CREATE TABLE "pump" (
	"pump_id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "pump_pump_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"serial_number" text NOT NULL,
	"pump_name" text,
	"model_name" text,
	"firmware_version" text,
	"customer_name" text,
	"fab_name" text,
	"tool_name" text,
	"coater_name" text,
	"nozzle_name" text,
	"resist_name" text,
	"fluid_name" text,
	"system_address" integer,
	"connection_details" text,
	"module_type" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pump_serial_number_unique" UNIQUE("serial_number")
);
--> statement-breakpoint
ALTER TABLE "alarm_event" ADD CONSTRAINT "alarm_event_pump_id_pump_pump_id_fk" FOREIGN KEY ("pump_id") REFERENCES "public"."pump"("pump_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispense_trace" ADD CONSTRAINT "dispense_trace_dispense_id_dispense_dispense_id_fk" FOREIGN KEY ("dispense_id") REFERENCES "public"."dispense"("dispense_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_pump_id_pump_pump_id_fk" FOREIGN KEY ("pump_id") REFERENCES "public"."pump"("pump_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pump_status" ADD CONSTRAINT "pump_status_pump_id_pump_pump_id_fk" FOREIGN KEY ("pump_id") REFERENCES "public"."pump"("pump_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "alarm_event_identity_idx" ON "alarm_event" USING btree ("pump_id","alarm_number","occurred_at");--> statement-breakpoint
CREATE INDEX "alarm_event_history_idx" ON "alarm_event" USING btree ("pump_id","occurred_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "dispense_identity_idx" ON "dispense" USING btree ("pump_id","cycle_number","triggered_at");--> statement-breakpoint
CREATE INDEX "dispense_history_idx" ON "dispense" USING btree ("pump_id","triggered_at" DESC NULLS LAST,"dispense_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "pump_status_history_idx" ON "pump_status" USING btree ("pump_id","observed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "pump_resist_idx" ON "pump" USING btree ("resist_name");