# Demo data

Start the backend first. Requires Python 3.10+.

This CLI creates native/demo traces through the write API, which still uses JSON trace objects. Bridge captures use the separate [SQL metadata and CSV workflow](cloud-operations.md#bridge-ingestion).

```sh
python3 scripts/demo_data.py pump --serial DEMO-001 --chemical NEG
# Replace 1 with the returned pump ID.
python3 scripts/demo_data.py dispense --pump-id 1 --cycle 101 --phase 0
python3 scripts/demo_data.py dispense --pump-id 1 --cycle 102 --phase 90
```

More options: `python3 scripts/demo_data.py --help`.

For a full test set (32 pumps, about 650 dispenses over 45 days, statuses, alarms and 27 saved
references), run `python3 scripts/seed_test_data.py`. Existing pumps and references are skipped.
The comments at the top of the script say what each pump covers.

## NEW! 
## Live data test (Status page)

`scripts/demo_data.py live` posts a new fake dispense every few seconds so you can watch the Status page update in real time. It runs against a local Docker database, so nothing reaches the shared cloud DB (for now).

Requires Docker, Node, and Python 3.10+.

### One-time setup

Create `server/secrets/local.env` (ignored by Git):

```
APP_ENV=dev
DB_CONNECTION_MODE=direct
DATABASE_URL=postgresql://skywater:skywater_dev@localhost:5432/skywater
TRACE_STORE=local
TRACE_OBJECT_DIR=data/trace-objects
PORT=5001
CLIENT_URL=http://localhost:5173
```

The credentials are the local defaults from `compose.local.yml`.

### Run it

From the repo root, in one terminal:

```sh
npm run db:local:up
ENV_FILE=secrets/local.env npm run db:migrate
ENV_FILE=secrets/local.env npm run dev
```

In a second terminal, create a test pump and note the `id` it prints:

```sh
python3 scripts/demo_data.py pump --serial LIVE-TEST --name "Live test"
```

Start the live feed, replacing `1` with your pump's id:

```sh
python3 scripts/demo_data.py live --pump-id 1 --start-cycle 1 --seed 1 --fail-rate 0.3
```

Open http://localhost:5173, pick the **LIVE-TEST** pump in the sidebar, and go to **Status**. Cycle, time, metrics and the chart should change about every 5 seconds, and roughly 3 in 10 cycles show a low match %. Stop with Ctrl-C (a `KeyboardInterrupt` traceback is expected and harmless).

### Options

| Flag | Default | Meaning |
| --- | --- | --- |
| `--pump-id` | required | Pump to post to |
| `--start-cycle` | 1 | First cycle number; must not already exist for that pump |
| `--interval` | 5 | Seconds between dispenses |
| `--count` | 0 | Number of dispenses; 0 runs until stopped |
| `--fail-rate` | 0.1 | Chance (0–1) a cycle gets a low match score |
| `--seed` | none | Fixed seed for repeatable values |
| `--recipe` | 7 | Recipe number sent |
| `--reference-cycle` | none | Reference cycle shown on Status |

Use `--dry-run` before `live` to print one dispense without sending it:

```sh
python3 scripts/demo_data.py --dry-run live --pump-id 1 --start-cycle 1
```

### Clean up

```sh
npm run db:local:down
```

This keeps the data. To wipe it, run `docker compose -f compose.local.yml down -v`.

### Limits

- Only the Status page is exercised. Confirm-page limits come from the pump (`DC_LIMITS`/`DC_STATUS`) and aren't collected yet.
- Data goes in through the write API with JSON traces. Real pumps arrive through the bridge with CSV traces, so this doesn't test that path.
