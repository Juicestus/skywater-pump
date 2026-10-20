# Parallel Reference System Notes

## Entegris reference

Each recipe selects a saved reference dispense. `referenceCycleNumber` records
the pump cycle used as that dispense's reference. It is a pump cycle number,
not our database dispense ID or a foreign key. Resolve its identity using the
physical pump, recipe, cycle, and timestamp because cycle counters can reset.
The reported DC and pressure/flow comparison values describe the pump's original
comparison against that reference.

The pump has one selected reference per recipe. Recent trace retention is limited,
and saved references can be replaced. This mechanism does not represent arbitrary
comparisons across historical dispenses or different pumps. Adding more values to
`referenceCycleNumber` would change its meaning.

## Portal reference layer

Our system needs to:

- Retain captured dispenses and their full traces beyond the pump's retention window.
- Preserve each dispense's original pump reference and reported DC values.
- Let users select any stored dispense as a comparison baseline for other stored
  dispenses, including across time and pumps. Chemical grouping helps organize comparisons.
- Use database dispense IDs for portal comparison selections or associations,
  independently of `referenceCycleNumber` and the pump's recipe configuration.
- Clearly distinguish portal-selected comparisons from the pump's original comparison.

The portal layer adds comparison choices without changing the pump's operational
reference. The backend supports saved references and their versions; the UI does
not expose the library or save controls. Comparison selections
remain in page state: there is no saved-comparison table, endpoint, or browser storage.
Numerical similarity scoring is deferred. Selecting and overlaying stored traces
does not define a new DC calculation.

## Using the portal

Profiling starts with **Base dispense** and a searchable pump picker. Selecting a
pump loads its latest stored dispense. **Latest** refreshes that choice; **Browse**
opens paged history to select an older dispense, including a cycle-number search.
Pump discovery searches on the server and requests only 25 summaries at a time,
so choosing among 200 pumps does not load their histories or samples into the UI.

Reference controls appear after a base is selected. **+** opens a pump picker and
then that pump's history; choose a dispense to add it as reference A, B, and so on.
Multiple references can be compared with the one base. Switching the base keeps other references and removes
any reference that becomes the base. Duplicate selections use stored dispense
IDs, so repeated pump cycle numbers remain distinct records.

The base and references use the same plain table and chart. Reference visibility
and removal work per row. Clearing the base returns to the initial picker and
clears the comparison. No chart, library query, or sample request runs before a
base is selected. Only visible selected channels load samples, and every original
point is loaded with its recorded unit and timestamp.

Saved-reference browsing, bookmarking, and version creation are not exposed in
the current UI. Reference uploads are not supported.

**Pump DC** is the original pump-reported pressure comparison. **Pump ref.** is the
original pump reference cycle, with recipe details in its tooltip. Neither field
changes when portal references are added or removed. No new similarity score is
calculated. A cycle number alone is insufficient to link an archived original
reference trace, so the UI does not assume a match after counter resets.

## Storage and API

`reference_profile` stores name, chemical grouping, and description.
`reference_version` stores an append-only version number, source provenance,
channel metadata, and an immutable trace-object reference. Every version comes from a stored
dispense and reuses its original trace object. Version creation locks the parent reference
so concurrent requests receive distinct version numbers. Each version has a global
database ID, separate from its displayed version number.

Back up the trace object files and PostgreSQL together. Public metadata responses
omit storage paths and checksums. Metadata discovery never opens sample files.

| Endpoint | Behavior |
| --- | --- |
| `GET /api/reference-profiles` | Paged metadata; `q` searches names/chemical literally, `chemical` filters a group, `limit`/`cursor` paginate. Includes latest-version metadata. |
| `POST /api/reference-profiles` | Creates a reference and v1 atomically: `{name, chemical, description?, dispenseId, notes?}`. |
| `GET /api/reference-profiles/:id` | Reference metadata with its latest version. |
| `GET /api/reference-profiles/:id/versions` | Paged immutable version metadata, newest first. |
| `POST /api/reference-profiles/:id/versions` | Appends `{dispenseId, notes?}`; does not replace any version. |
| `GET /api/reference-profiles/:id/versions/:versionId` | Metadata for the exact selected version. |
| `GET /api/reference-profiles/:id/versions/:versionId/traces/:channelKey/samples` | Original offsets and decimal/null values with `startIndex`/`limit`; each response is limited to 4096 points. |

Run `npm run db:migrate` before using the new reference endpoints. Migration
`0004_portal_references` adds the two reference tables without changing historical
dispenses or pump configuration. No saved comparisons or similarity scores are added.
