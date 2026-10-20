# Add demo data through the API

`scripts/demo_data.py` uses Python 3.10+ and its standard library. No pip packages
or database credentials are needed. Start the migrated backend as described in
the main README. The script sends HTTP requests to `http://localhost:5001/api`;
use `--url http://host:port/api` before the command to select another API.

Each command adds the record you describe. It does not load a fixed dataset.
The backend writes PostgreSQL records and trace objects using its configured
`TRACE_OBJECT_DIR`. The Profiling page reads these records on demand. Reopen a
pump picker or refresh its dispense history to discover newly added records.
The explicit `?demo=1` mode uses separate built-in samples.

## Pumps and phase-shifted dispenses

Run from the repository root:

```sh
python3 scripts/demo_data.py pump --serial DEMO-001 --name 'Demo pump A' \
  --tool TRK30 --coater 2-2 --nozzle R3 --chemical NEG
```

Use the returned pump `id` below (the examples assume `1`):

```sh
python3 scripts/demo_data.py dispense --pump-id 1 --cycle 101 \
  --phase 0 --amplitude 3 --offset 5 --frequency 1 \
  --duration 3 --sample-ms 20 --set pressureMatchPct=97

python3 scripts/demo_data.py dispense --pump-id 1 --cycle 102 \
  --phase 90 --amplitude 3 --offset 5 --frequency 1 \
  --duration 3 --sample-ms 20 --set pressureMatchPct=92
```

These produce distinguishable `dispense_pressure` curves in psi. The formula is
`offset + amplitude * sin(2*pi*frequency*t + phase*pi/180)`, with `t` measured in
seconds from the first sample. Phase is in degrees, frequency is in Hz, and
amplitude/offset use the channel's unit. Samples are stored as decimal strings
with six decimal places. `--start-ms -2000` shifts the time axis to begin two
seconds before the trigger. The final sample is at or before `--duration`.

`--at 2026-10-17T12:00:00Z` sets the dispense timestamp. Otherwise the server uses
the current time. `--recipe` and `--reference-cycle` set their corresponding
fields. Use different cycle numbers or timestamps for additional dispenses;
reusing the same pump, cycle, and timestamp returns HTTP 409.

For multiple channels, repeat `--trace CHANNEL UNIT AMPLITUDE OFFSET HZ PHASE`:

```sh
python3 scripts/demo_data.py dispense --pump-id 1 --cycle 103 \
  --trace dispense_pressure psi 3 5 1 0 \
  --trace fill_pressure psi 1 -2 1 90 \
  --trace dispense_position ml 0.4 0.5 0.5 0 \
  --trace fill_position ml 0.4 0.5 0.5 180
```

Custom traces replace the default pressure trace. `--phase` adds a phase shift
to every custom trace. `--duration`, `--sample-ms`, and `--start-ms` apply to all
generated channels. Use `-` for a unitless channel.

## Other records and fields

```sh
# Update selected metadata of an existing pump.
python3 scripts/demo_data.py pump --id 1 --set fluidName='Negative resist'

# Status observations and alarms.
python3 scripts/demo_data.py status --pump-id 1 --code 0 --online \
  --set lastDispenseCycle=103 --set lastConfirmationPct=97 \
  --set dispensePressurePsi=5.5 --set unclearedAlarmCount=0

python3 scripts/demo_data.py alarm --pump-id 1 --number 1 --code 42 \
  --severity 2 --set cycleNumber=103 --set alarmData=123
```

Every command accepts repeatable `--set field=value` arguments and
`--data '{"field":"value"}'` or `--data @payload.json`. Fields use the camelCase
names from `server/src/db/schema.ts`. JSON input is applied first, named flags
next, and `--set` last. Values in `--set` are parsed as JSON when possible;
otherwise they remain text. For precise decimals, pass a JSON string, for example
`--set 'refAvgDispensePressurePsi="2.1234567890123456789"'`.

Supported data includes all existing pump installation/configuration fields,
dispense measurements and reference comparison values, status observations,
alarm events, and trace channels. IDs and record-creation timestamps are managed
by the server; parent IDs come from the URL. Pump serial numbers identify physical
pumps and cannot be changed by metadata updates. Separate reusable reference
profile objects are not part of the current database model.

Explicit traces use the existing format. This supports measurements, integer
codes, bitfields, missing samples (`null`), and regular or explicit timing:

```json
{
  "cycleNumber": 104,
  "referenceCycleNumber": 99,
  "pressureMatchPct": "97",
  "traces": [{
    "channelKey": "system_status",
    "unit": null,
    "valueKind": "code",
    "values": ["0", "1", null],
    "offsetsMs": ["-5", "0", "7"]
  }]
}
```

Pass that object using `dispense --pump-id 1 --data @payload.json`. Provided
traces take precedence over generation. For regular timing, replace `offsetsMs`
with `startOffsetMs` and `sampleIntervalMs`, both decimal strings.

Use `dispense --no-traces` to create only the dispense metadata, then
`traces --dispense-id ID` to generate and attach its channels later. The `traces`
command also accepts `--data '{"channels":[...]}'` for explicit samples. Submit
all channels together: each dispense has one immutable trace object, and attempts
to replace or append to it return HTTP 409.

Add `--dry-run` before the command to print its request without sending it.
Each command also has `--help`.

## API routes

| Method and route | Body |
| --- | --- |
| `POST /api/pumps` | `serialNumber` plus pump fields |
| `PATCH /api/pumps/:pumpId` | Pump fields to update, excluding serial number |
| `POST /api/pumps/:pumpId/dispenses` | `cycleNumber`, optional `triggeredAt`, summary/reference fields, optional `traces` array |
| `POST /api/dispenses/:dispenseId/traces` | `channels` array |
| `POST /api/pumps/:pumpId/statuses` | Status fields; `observedAt` defaults to now |
| `POST /api/pumps/:pumpId/alarms` | `alarmNumber`, `alarmCode`, `severityCode`, optional alarm fields; `occurredAt` defaults to now |

Creation returns HTTP 201 with the inserted record; pump updates return 200.
Missing parents return 404, duplicate identities or existing trace objects return
409, and malformed fields return 400. JSON request bodies are limited to 10 MB.
Dispense metadata and its trace references are committed in one transaction.

Use the existing pump/dispense/trace GET routes to read the result. New
`GET /api/pumps/:pumpId/statuses` and `/alarms` routes accept `limit` and `cursor`
and return `{items, nextCursor}`, newest inserted ID first. `limit=1` retrieves
the most recently added observation/event, which may differ from event-time order
when backfilling historical records.

## Verification

The integration test calls the Python CLI against a real HTTP server, reads its
records back, and checks duplicate handling and transaction rollback:

```sh
TEST_DATABASE_URL=postgresql://user:password@localhost:5432/skywater_test \
  npm run test:api -w server
```

Use a dedicated test database: the test applies migrations. It cleans up its
records and temporary trace files. Set `PYTHON` if your interpreter has a
different command name. `npm test` runs the existing database-free tests.
