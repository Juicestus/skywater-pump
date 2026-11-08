# Data model

The [schema](../../server/src/db/schema.ts) is the current implementation. The [bridge writer contract](../cloud-operations.md#bridge-ingestion) describes inserts and CSV uploads.

- `pump` stores the unique `serial_number`; `dispense.pump_id` links each capture to it. The `dispense_pump_cycle_key` constraint makes `(pump_id, cycle_number)` unique. A different trigger time does not permit reuse of that pump/cycle pair.
- Bridge metadata uses the supplied SQL column names, including `reference_ready_pressure_psi`. PostgreSQL generates pump and dispense IDs; the bridge's dispense `serial_number` is a lookup key rather than another stored column.
- `dispense.trace_object_uri` points to the waveform CSV in the selected GCS environment. It can start with the column-name row or include the original metadata section ending in `END OF HEADER`. The API reads channels and samples using the SQL metadata; bridge writes do not need `dispense_trace` or `dispense_trace_object` rows.
- `dispense_trace` and `dispense_trace_object` remain for JSON-only historical captures and native/demo writes. A CSV URI takes precedence over any old JSON trace copy.
- `reference_profile` and `reference_version` retain portal comparisons. Saving a version creates an immutable JSON snapshot so it stays readable if the source CSV changes or disappears.

The diagram below is the **original discussion draft**, not the current CSV/object-storage schema. Its generator reproduces that draft.

![Proposed pump database ERD](pump_database_erd.png)

Regenerate with Pillow installed:

```sh
python3 docs/database/create_erd.py
```
