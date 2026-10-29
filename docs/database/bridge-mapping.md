# Bridge field mapping

Fixture source: `Juicestus/entegris-bridge` at `8122fd5`. Files and SHA-256 hashes are pinned in `server/test/fixtures/bridge-8122fd5/manifest.json`; the submodule remains at `e8260b7`.

SQL uses snake_case; the API retains camelCase. Nullable fields remain unknown when absent. Import timestamps preserve their source timezone instant; clock offsets are never applied. Diagnostic arrays are validated by the application and stored as JSONB. Raw objects, repair details, pump diagnostics, and connection details are private.

## Pump (20 fields)

| Source field | Destination / behavior |
| --- | --- |
| `pump_id` | Database-generated; non-null supplied IDs must match the resolved existing row |
| `serial_number` | `serial_number` (same SQL column) |
| `pump_name` | `pump_name` (same SQL column) |
| `model_name` | `model_name` (same SQL column) |
| `firmware_version` | `firmware_version` (same SQL column) |
| `customer_name` | `customer_name` (same SQL column) |
| `fab_name` | `fab_name` (same SQL column) |
| `tool_name` | `tool_name` (same SQL column) |
| `coater_name` | `coater_name` (same SQL column) |
| `nozzle_name` | `nozzle_name` (same SQL column) |
| `resist_name` | `resist_name` (same SQL column) |
| `fluid_name` | `fluid_name` (same SQL column) |
| `system_address` | `system_address` (same SQL column) |
| `connection_details` | `connection_details` (same SQL column) |
| `module_type` | `module_type` (same SQL column) |
| `created_at` | Database-generated; supplied time must match the existing pump |
| `serial_number_from_status` | `serial_number_from_status` (same SQL column) |
| `read_at` | `read_at`: update pump snapshot only when newer |
| `pump_clock_offset_sec` | `pump_clock_offset_sec` (same SQL column) |
| `problems` | `problems` (same SQL column) |

## Dispense (37 fields)

| Source field | Destination / behavior |
| --- | --- |
| `dispense_id` | Database-generated; non-null supplied IDs must match the resolved existing row |
| `pump_id` | Database-generated; non-null supplied IDs must match the resolved existing row |
| `cycle_number` | `cycle_number` (same SQL column) |
| `triggered_at` | `triggered_at` (same SQL column) |
| `recipe_number` | `recipe_number` (same SQL column) |
| `job_info` | `job_info` (same SQL column) |
| `reference_cycle_number` | `reference_cycle_number` (same SQL column) |
| `firmware_version` | `firmware_version` (same SQL column) |
| `sample_interval_ms` | `sample_interval_ms` (same SQL column) |
| `recorded_at` | `recorded_at`: required bridge collection time, never arrival time |
| `serial_number` | Validate against pump serial; resolve `pump_id`; retain original in private JSON |
| `trace_object_uri` | Resolve only within bundle/environment; replace with immutable archived CSV URI including SHA-256 |
| `sample_count` | `sample_count` (same SQL column) |
| `start_of_cycle_sample` | `start_of_cycle_sample` (same SQL column) |
| `dispense_end_sample` | `dispense_end_sample` (same SQL column) |
| `filtration_end_sample` | `filtration_end_sample` (same SQL column) |
| `fill_end_sample` | `fill_end_sample` (same SQL column) |
| `end_of_cycle_sample` | `end_of_cycle_sample` (same SQL column) |
| `profile_type` | `profile_type` (same SQL column) |
| `encoding` | `encoding` (same SQL column) |
| `recipe_title` | `recipe_title` (same SQL column) |
| `slot_id` | `slot_id` (same SQL column) |
| `dispense_volume_setpoint_ul` | `dispense_volume_setpoint_ul` (same SQL column) |
| `dispense_volume_measured_ml` | `dispense_volume_measured_ml` (same SQL column) |
| `confirmation_pct` | `confirmation_pct` (same SQL column) |
| `ready_pressure_psi` | `ready_pressure_psi` (same SQL column) |
| `reference_ready_pressure_psi` | `ref_ready_pressure_psi` (one writable measurement) |
| `header_available` | `header_available` (same SQL column) |
| `newest_cycle_at_collection` | `newest_cycle_at_collection` (same SQL column) |
| `cycles_behind` | `cycles_behind` (same SQL column) |
| `reconstructed` | `reconstructed` (same SQL column) |
| `repairs` | `repairs` (same SQL column) |
| `blank_traces` | `blank_traces` (same SQL column) |
| `retries` | `retries` (same SQL column) |
| `failed_chunks` | `failed_chunks` (same SQL column) |
| `decoder_version` | `decoder_version` (same SQL column) |
| `problems` | `problems` (same SQL column) |

Capture identity is `(pump_id, cycle_number, triggered_at)`, including after counter reset. `ingested_at` records normalization arrival; `raw_bundle_sha256` records archived bundle identity. Phase sample indexes are separate from existing seconds-based fields. Volume setpoint uses µl, measured volume uses ml, and confirmation is independent of existing comparison percentages.
