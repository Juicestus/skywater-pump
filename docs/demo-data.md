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
