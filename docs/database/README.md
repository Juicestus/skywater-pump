# Candidate physical ERD

Candidate physical ERD for team discussion. Not yet conformed to any particular database technology.

![Proposed pump database ERD](pump_database_erd.png)

## Boxes

| Object | Purpose |
| --- | --- |
| `pump` | Identifies a pump and its current installation and configuration. |
| `pump_status` | Records timestamped operating status and comparison parameters. |
| `alarm_event` | Optionally retains pump alarm history. |
| `dispense` | Records one dispense action, trace metadata, measurements, and reference comparison values. |
| `dispense_sample` | Stores time-series measurements for a dispense. |
| `reference_profile` | Describes an uploaded, reusable comparison baseline. |
| `reference_sample` | Stores the baseline's time-series measurements. |

The three sections inside `dispense` belong to one object.

## Generate the image

From the repository root, create a Python environment and install Pillow:

```sh
python3 -m venv /tmp/skywater-erd-venv
/tmp/skywater-erd-venv/bin/python -m pip install Pillow
```

Run the generator:

```sh
/tmp/skywater-erd-venv/bin/python docs/database/create_erd.py
```

This updates `docs/database/pump_database_erd.png` and also writes an SVG and evidence notes alongside it. Edit `TABLES` and `RELATIONS` in `create_erd.py`, then rerun to change the model. Original project files are not needed.

Use `--out-dir /tmp/skywater-erd` to preview changes in another folder, or `--no-png` to generate only SVG and notes without Pillow.
