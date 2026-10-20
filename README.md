# SkyWater Pump Portal

React, Express, and PostgreSQL portal for comparing SkyWater's Entegris pump data.

**Current status:** Profiling reads stored pump data. Status, Confirm, Export Data,
and live bridge ingestion are unfinished.

## Quick start

Requires Node.js **20.19+ or 22.12+** and npm. Run from the repository root:

```bash
npm install
npm run dev -w client
```

Open [http://localhost:5173/?demo=1](http://localhost:5173/?demo=1) for mock data
without a backend.

## Backend development

For first-time setup, install dependencies as above, then:

```bash
cp server/.env.example server/.env
npm run db:local:up
npm run db:migrate
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) for database-backed Profiling.
The API defaults to port **5001**.

- `db:local:up` requires Docker Desktop. For an existing PostgreSQL server, set
  `DATABASE_URL` in `server/.env` and skip that command.
- Keep an existing `.env`; update it against `.env.example` as needed. Stop the
  server before running migrations.
- For example data, run `git submodule update --init --recursive`, then
  `npm run db:seed`.
- Back up PostgreSQL and `TRACE_OBJECT_DIR` together; traces default to
  `server/data/trace-objects`.

## Documentation

- [Demo data and write API](docs/demo-data.md)
- [Profiling data loading and read API](docs/profiling.md)
- [Comparison references](docs/parallel-reference-system-notes/README.md)
- [Data model and ERD](docs/database/README.md)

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
