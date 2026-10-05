# SkyWater Pump Portal

## For Demo Only

Current Status: The client is a Vite + React starter page. There is no database or real data yet, so for now only the client needs to run.

### Prerequisites

- **Node.js 20.19+ or 22.12+** (check with `node -v`)
- npm (comes with Node)

2. Install dependencies from the repo root (this installs client and server packages):
   ```bash
   npm install
   ```

3. Start the client:
   ```bash
   npm run dev -w client
   ```

4. Open the URL shown in the terminal, usually **http://localhost:5173**.


## Description

During photolithography, front-end and back-end pumps work together, but they run on separate software systems that do not communicate with each other. This project delivers a MERN-stack web portal that aggregates this pump data into one accessible online database. Allowing maintenance staff to use information that was previously difficult to access. 

This project combines full-stack development, database design, systems integration, and industrial data in a real wafer-manufacturing enviornment.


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
