# SkyWater Pump Portal

React, Express, and PostgreSQL portal for comparing SkyWater's Entegris pump data.

Profiling reads pump CSV traces directly and preserves immutable saved references. Explicit bridge bundle ingestion is supported; a continuously running collector and public hosting remain separate work.

The 2026-10-29 rollout applied migration `0006_align_bridge_field_names` to `skywater_dev`, `skywater_prod`, and `skywater_test`. Bridge metadata uses the supplied SQL field names, including `reference_ready_pressure_psi`; dispense `serial_number` resolves through `pump_id`. See [connection details and the rollout record](docs/cloud-operations.md#current-infrastructure-and-rollout) and the [direct-writer contract](docs/cloud-operations.md#bridge-ingestion).

## Cloud development

Requires Node.js **20.19+ or 22.12+** and npm. Supply the private development env file and service-account key under ignored `server/secrets/`, then run from the repository root:

```sh
npm install
ENV_FILE=secrets/dev.env npm run db:check
ENV_FILE=secrets/dev.env npm run db:migrate
ENV_FILE=secrets/dev.env npm run dev
```

Alternatively configure private `server/.env` using `server/.env.example` and omit `ENV_FILE`. Preserve an existing env file before activation. Runtime uses Cloud SQL and GCS directly from Node, without Docker, gcloud login or an external SQL proxy. The API defaults to port **5001**; open [Profiling](http://localhost:5173). Never put credentials in frontend variables.

The supplied key can access all three environments. Database names and GCS folders separate their data; this credential is not restricted to one environment. Run `ENV_FILE=secrets/dev.env npm run cloud:check` as a separate diagnostic: it verifies SQL and GCS access, then currently exits nonzero because its isolation check requires dev/test credentials to be denied production reads. See [access verification and isolation](docs/cloud-operations.md#access-verification-and-isolation).

```sh
ENV_FILE=secrets/dev.env npm run bridge:import -- server/test/fixtures/bridge-8122fd5 ML08333/74645/dispense.json
npm test
npm run build
```

API tests require an explicit test target and are not included in `npm test`. Use the [cloud API test command](docs/cloud-operations.md#tests-and-local-fallback) to select `skywater_test` with the supplied shared key. The original `postgres` administrator is reused; no extra SQL users are needed.

## Demo and explicit local development

Run `npm run dev -w client` and open [demo mode](http://localhost:5173/?demo=1) for mock data. Direct PostgreSQL and local trace storage remain explicit options; Docker Compose is optional (`npm run db:local:up`). Cloud errors never silently fall back to local data.

## Documentation

- [Recreate the Google Cloud setup](docs/cloud-setup.md)
- [Cloud startup, access, CSV ingestion and rollback](docs/cloud-operations.md)
- [Demo data](docs/demo-data.md)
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
