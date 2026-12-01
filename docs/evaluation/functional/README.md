# Functional evaluation archive (FC1–FC4)

Raw material behind the report's Section 7.2.2 *Results and Discussion*, which evaluates the functional claims and
success criteria of Table 3. The report gives the summary and interpretation; this folder keeps the scripts and raw
outputs so the numbers can be checked and reproduced.

Run on 2026-11-17 and reproduced from this folder on 2026-11-20 with identical results.

| Component | Revision |
| --- | --- |
| Portal | `integrate-all` at `0bcc695` |
| Bridge | `entegris-bridge` master at `6954dfb` (six commits ahead of the `bridge/` submodule pin `f477ae9`) |

## Contents

| Path | What it is |
| --- | --- |
| `harness/setup.sh` | Builds the isolated environment: a throwaway PostgreSQL cluster on `127.0.0.1:55439`, an empty local trace store, an export of the bridge revision, a Python venv, and the portal migrations |
| `harness/bridge_harness.py` | Runs the bridge's own extraction, rendering and PostgreSQL writer against three in-process mock NCS gateways, and injects gateway outages, bus damage, refused headers, a database outage, duplicates, replays and a cycle-counter reset (FC4). Also checks the stored CSVs against the samples the mock pumps sent (FC1 ground truth) |
| `harness/portal_harness.mts` | Runs the portal's Express app in-process. Replays four fixture captures through the bundle import, seeds a synthetic fleet through the API (6 pumps, 900 dispenses, 60 alarms, 54 deviations), then checks FC1 (every value against its source), FC2 (listings, date windows, pre-fault windows), FC3 (alert surface), FC4 portal-side conditions and the D6 guards |
| `results/bridge.json` | Every bridge check with expected and observed outcomes, the run log, and the per-dispense ground-truth comparison |
| `results/portal.json` | FC1–FC4 tallies, mismatches (none), coupled-pump timing, FC3 probes, FC4 checks, integrity and D6 results |
| `results/bridge-runs/*.json` | The bridge's own `run.json` for each collection run, which is where it logs outages and write errors |

Scratch paths in the results are replaced with `<scratch>`.

## Headline numbers

| Claim | Result | Outcome |
| --- | --- | --- |
| FC1 | 658,270/658,270 trace values and 572/572 summary fields match their source. Pump-to-CSV ground truth: 471,680 values, 0 mismatches. Coupled pumps sit 37 s apart in absolute time because the pump clock offset is not corrected | Partial success |
| FC2 | 29/29 listings, 137/137 date windows, 120/120 pre-fault windows (310 dispenses). 60/60 alarms retrievable by pump, but a date filter on alarms is rejected (HTTP 400) | Success (API level) |
| FC3 | 0/60 alarms and 0/54 deviations shown as alerts. The bridge collected 0/6 alarms held by the mock pumps. No way to configure an operating range | Failure |
| FC4 | 36/42 injected conditions handled. 16 of the 22 bridge checks are injected conditions (11 handled); the other 6 are baseline collection checks. 25 of 26 portal checks were handled. Silent overwrite or loss occurred on duplicate re-collection, on a cycle-counter reset, and on gaps longer than the pump's buffer | Failure |

## Reproducing

Needs PostgreSQL 14+ binaries (`initdb`, `pg_ctl`), Python 3.10+, Node.js with the repository's `npm install`, and
network access to fetch the bridge. No cloud credentials are read: the portal runs with `DB_CONNECTION_MODE=direct`
and `TRACE_STORE=local`, and its configuration guards refuse non-test targets.

```sh
SCRATCH=/tmp/skywater-eval
docs/evaluation/functional/harness/setup.sh "$SCRATCH"
"$SCRATCH/venv/bin/python" -I docs/evaluation/functional/harness/bridge_harness.py "$SCRATCH"
cd server && . "$SCRATCH/test.env.sh" && npx tsx ../docs/evaluation/functional/harness/portal_harness.mts "$SCRATCH"
LC_ALL=C pg_ctl -D "$SCRATCH/pgdata" stop
```

Run the bridge harness first, because the portal harness evaluates the data the bridge wrote. To re-run, run
`setup.sh` again; it truncates the database and clears the store. Fresh results are written to `$SCRATCH/results/`.

## Scope and caveats

- The mock gateway was written by the team from the vendor specification, so it cannot catch a misreading that the mock and the bridge share. No physical pump was used.
- The cloud blob writer was replaced by a writer into the portal's local store. The Azure HTTPS proxy uses the same `PostgresDBWriter`, so the duplicate and ordering findings apply to it. Azure Blob and GCS URI handling were not exercised.
- UI conclusions come from inspecting the client source: it never requests `/alarms` or `/statuses`, and never reads the quality fields such as `blankTraces`, `reconstructed` and `cyclesBehind`. No rendered sessions were observed.
- Each run is a single deterministic run with fixed seeds.
