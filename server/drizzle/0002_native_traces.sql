CREATE TABLE "dispense_trace_chunk" (
	"trace_id" bigint NOT NULL,
	"start_index" integer NOT NULL,
	"sample_values" numeric[] NOT NULL,
	"offsets_ms" numeric[],
	CONSTRAINT "dispense_trace_chunk_trace_id_start_index_pk" PRIMARY KEY("trace_id","start_index"),
	CONSTRAINT "dispense_trace_chunk_start_check" CHECK ("dispense_trace_chunk"."start_index" >= 0 and "dispense_trace_chunk"."start_index" % 2048 = 0),
	CONSTRAINT "dispense_trace_chunk_values_check" CHECK (cardinality("dispense_trace_chunk"."sample_values") between 1 and 2048
    and array_ndims("dispense_trace_chunk"."sample_values") = 1 and array_lower("dispense_trace_chunk"."sample_values", 1) = 1
    and array_position("dispense_trace_chunk"."sample_values", 'NaN'::numeric) is null
    and array_position("dispense_trace_chunk"."sample_values", 'Infinity'::numeric) is null
    and array_position("dispense_trace_chunk"."sample_values", '-Infinity'::numeric) is null),
	CONSTRAINT "dispense_trace_chunk_offsets_check" CHECK ("dispense_trace_chunk"."offsets_ms" is null or (
    cardinality("dispense_trace_chunk"."offsets_ms") = cardinality("dispense_trace_chunk"."sample_values")
    and array_ndims("dispense_trace_chunk"."offsets_ms") = 1 and array_lower("dispense_trace_chunk"."offsets_ms", 1) = 1
    and array_position("dispense_trace_chunk"."offsets_ms", null) is null
    and array_position("dispense_trace_chunk"."offsets_ms", 'NaN'::numeric) is null
    and array_position("dispense_trace_chunk"."offsets_ms", 'Infinity'::numeric) is null
    and array_position("dispense_trace_chunk"."offsets_ms", '-Infinity'::numeric) is null))
);
--> statement-breakpoint
CREATE TABLE "dispense_trace" (
	"trace_id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "dispense_trace_trace_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"dispense_id" bigint NOT NULL,
	"channel_key" text NOT NULL,
	"unit" text,
	"value_kind" text NOT NULL,
	"sample_count" integer NOT NULL,
	"start_offset_ms" numeric NOT NULL,
	"sample_interval_ms" numeric,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dispense_trace_channel_check" CHECK ("dispense_trace"."channel_key" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "dispense_trace_kind_check" CHECK ("dispense_trace"."value_kind" in ('measurement', 'code', 'bitfield')),
	CONSTRAINT "dispense_trace_count_check" CHECK ("dispense_trace"."sample_count" > 0),
	CONSTRAINT "dispense_trace_start_check" CHECK ("dispense_trace"."start_offset_ms" not in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)),
	CONSTRAINT "dispense_trace_interval_check" CHECK ("dispense_trace"."sample_interval_ms" is null or
    ("dispense_trace"."sample_interval_ms" > 0 and "dispense_trace"."sample_interval_ms" < 'Infinity'::numeric))
);
--> statement-breakpoint
ALTER TABLE "dispense_trace_chunk" ADD CONSTRAINT "dispense_trace_chunk_trace_id_dispense_trace_trace_id_fk" FOREIGN KEY ("trace_id") REFERENCES "public"."dispense_trace"("trace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispense_trace" ADD CONSTRAINT "dispense_trace_dispense_id_dispense_dispense_id_fk" FOREIGN KEY ("dispense_id") REFERENCES "public"."dispense"("dispense_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dispense_trace_channel_idx" ON "dispense_trace" USING btree ("dispense_id","channel_key");