# SkyWater Pump Portal

## For DB-UI Demo Only

The client is a React demo. The Profiling page and sidebar pump picker read pumps
and dispenses from the backend API (PostgreSQL/Drizzle). If the API can't be
reached, the client falls back to built-in mock data and says so at the top of the
page. The Status, Confirm, and Export Data pages are not connected yet, and live
Entegris collection through the bridge remains to be implemented.

### Prerequisites

- **Node.js 20.19+ or 22.12+**
- npm (comes with Node)
- **Docker Desktop**, only for the local database (see [Backend development](#backend-development))

### Quick start (mock data only)

1. Install dependencies from the repo root:
   ```bash
   npm install
   ```

2. Start the client:
   ```bash
   npm run dev -w client
   ```

3. Open the URL shown in the terminal, usually **http://localhost:5173**. With no
   backend running, it shows mock data.

To see real data from the database, follow [Backend development](#backend-development)
instead, which starts the client and server together.

## Backend development

After installing dependencies, configure the server and start it with the client:

```bash
cp server/.env.example server/.env
npm run db:local:up
npm run db:migrate
npm run dev
```

NOTE: If you already have a `server/.env` from an earlier version, re-copy it from `server/.env.example` or update it to match (`PORT=5001` and `DATABASE_URL`).

`db:local:up` uses Docker for a local development database. To use an existing
PostgreSQL server, set `DATABASE_URL` in `server/.env` and skip that step.
Docker is not required on the deployment computer. Stop the server before running
migrations. The API defaults to port 5001 (macOS AirPlay Receiver uses 5000).

Optionally initialize the bridge submodule with `git submodule update --init --recursive`
and run `npm run db:seed` to load the example CSV. Production data will come through
the bridge. Trace samples are local files under `server/data/trace-objects`
(configurable with `TRACE_OBJECT_DIR`); back them up together with PostgreSQL.

To add custom demo records through the API, use the standard-library Python CLI:

```bash
python3 scripts/demo_data.py pump --serial DEMO-001 --name 'Demo pump' --chemical NEG
# Use the returned pump ID:
python3 scripts/demo_data.py dispense --pump-id 1 --cycle 101 --phase 90
```

See [demo data and write API](docs/demo-data.md) for waveform options, multiple
channels, status/alarm records, and arbitrary field input. Reload the page after adding data; for now, the UI fetches when the page is loaded.

## Description

During photolithography, front-end and back-end pumps work together, but they run on separate software systems that do not communicate with each other. This project delivers a React, Express, Node.js, and PostgreSQL web portal that aggregates this pump data into one accessible online database. This allows maintenance staff to use information that was previously difficult to access.

This project combines full-stack development, database design, systems integration, and industrial data in a real wafer-manufacturing environment.


## Design documentation

- [Proposed pump data model and ERD](docs/database/README.md) — draft for discussion; includes the diagram and Python generator.

## Team

| Role              | Name                  | Email                                    |
| ---               | ---                   | ---                                      |
| Team Member       | Justus Languell       | <justus@tamu.edu>                        |
| Team Member       | Jacob Daniels         | <jrd5235@tamu.edu>                       |
| Team Member       | Owen Cai              | <billert@tamu.edu>                       |
| Team Member       | Junseok Kim           | <kjs@tamu.edu>                           |
| SkyWater Lead     | Carson Laughery       | <carson.laughery@skywatertechnology.com> |
| SkyWater Sponsor  | Raul Montano          | <raul.montano@skywatertechnology.com>    |
| Professor         | Dr. Tracy Hammond     | <hammond@tamu.edu>                       |
| TA                | Fatemeh Mirhosseini   | <fatemeh.mirhosseini@tamu.edu>           |
