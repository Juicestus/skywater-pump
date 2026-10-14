# Database and API — October 12

The Express server connects to PostgreSQL through Drizzle. The schema is defined
in TypeScript, and committed migrations create and update the database.
`DATABASE_URL` selects the database; Docker is optional for local development.

PostgreSQL stores pump identity and installation details, dispense summaries and
reference measurements, and trace metadata. Tables also exist for status
observations and alarms, but live collection is not implemented yet.

Each dispense can reference one immutable JSON object containing all its trace
channels and samples. Objects currently live in a local directory configured by
`TRACE_OBJECT_DIR`. PostgreSQL stores the object key, checksum, size, and channel
metadata. Decimal samples remain strings to preserve precision; missing samples
are null. No application compression is used. Database and object files need to
be backed up together.

The read-only API exposes pumps, paginated dispense history, dispense details,
trace channel metadata, and paginated channel samples. Pump and history lists
use cursors; history also supports date ranges. Summary and metadata requests
query PostgreSQL. Sample requests retrieve and verify the referenced object,
then return the requested values and time offsets as JSON. Sample pagination
limits the response; the current implementation reads the whole object.

The CSV importer only seeds development examples. Its original export data is
kept separately and is not exposed through the API. Production bridge ingestion
and the UI connection remain to be implemented. Health endpoints check the
server and database connection.
