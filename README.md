# SkyWater Pump Portal

React, Express, and PostgreSQL portal for comparing SkyWater's Entegris pump data.

Profiling reads stored pump data and immutable saved references. Explicit bridge bundle ingestion is supported; a continuously running collector and public hosting remain separate work.

## Cloud development

Requires Node.js **20.19+ or 22.12+** and npm. Supply the private development env file and service-account key under ignored `server/secrets/`, then run from the repository root:

```sh
npm install
ENV_FILE=secrets/dev.env npm run db:check
ENV_FILE=secrets/dev.env npm run cloud:check
ENV_FILE=secrets/dev.env npm run db:migrate
ENV_FILE=secrets/dev.env npm run dev
```

Alternatively configure private `server/.env` using `server/.env.example` and omit `ENV_FILE`. Preserve an existing env file before activation. Runtime uses Cloud SQL and GCS directly from Node, without Docker, gcloud login or an external SQL proxy. The API defaults to port **5001**; open [Profiling](http://localhost:5173). Never put credentials in frontend variables.

The supplied dev key currently has production object-read access; `cloud:check` reports this as an isolation blocker. See the access setup and verified findings in [cloud operations](docs/cloud-operations.md).

```sh
ENV_FILE=secrets/dev.env npm run bridge:import -- server/test/fixtures/bridge-8122fd5 ML08333/74645/dispense.json
npm test
npm run build
ENV_FILE=secrets/test.env npm run test:api
```

API tests require a dedicated test target and are not included in `npm test`. Test and production private bundles need their own scoped identities. The original postgres administrator is reused; no extra SQL users are needed.

## Demo and explicit local development

Run `npm run dev -w client` and open [demo mode](http://localhost:5173/?demo=1) for mock data. Direct PostgreSQL and local trace storage remain explicit options; Docker Compose is optional (`npm run db:local:up`). Cloud errors never silently fall back to local data.

## Documentation

- [Recreate the Google Cloud setup](docs/cloud-setup.md)
- [Cloud startup, access, ingestion, reconciliation and rollback](docs/cloud-operations.md)
- [Bridge field mapping](docs/database/bridge-mapping.md)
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
