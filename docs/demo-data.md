# Demo data

Start the backend first. Requires Python 3.10+.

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
