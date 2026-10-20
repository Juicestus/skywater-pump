# Profiling data loading and read API

For base/reference selection behavior, see [comparison references](parallel-reference-system-notes/README.md).

## Discovery and history

Pump pickers search on the server and request up to 25 summaries at a time.
Selecting a base pump uses its latest stored dispense; **Browse** opens paged
history. Adding a reference opens a pump picker followed by its history.
Older/Newer load one history page at a time.

Cycle-number searches can return multiple records after a pump counter resets.
Selections use global database dispense IDs; the table displays the pump cycle
and recording timestamp separately. Latest means newest `triggeredAt`, with
database ID breaking timestamp ties.

Discovery never downloads every pump's history or samples, and none of these
requests read trace sample files. Refresh the history or reopen a picker to
discover newly added records.

## Selected traces

Only visible, selected profiles and enabled trace channels download samples.
Every original point is fetched through all sample pages, including decimal
strings, null readings, and original regular or irregular time offsets. No
downsampling or point limit is applied to a selected trace. Plotting uses the
original timestamps rather than resampling onto a regular grid.

Failed or incomplete traces show a local error and can be retried while other
profiles remain usable. Chart axes, tooltips, and table readings use each trace's
recorded unit. Different units use separate scales; missing units are labeled
explicitly. No unit conversion or normalization is applied.

Hiding/removing a profile or disabling a channel cancels unused requests and
releases its samples. Requests are deduplicated while active, at most six HTTP
reads run together, and inactive query data is released.

## Read API

All discovery endpoints keep page-size limits.

| Route | Query / response |
| --- | --- |
| `GET /api/pumps` | `q` searches serial/name literally; `chemical` filters the UI chemical grouping; `hasDispenses=true` skips pumps without history. Each pump includes nullable `latestDispense` identity/timestamp metadata. `limit`/`cursor` paginate. |
| `GET /api/chemicals` | Distinct chemical names with `q`, `limit`, and an opaque text `cursor`; returns `{items, nextCursor}`. Grouping uses resist name, then fluid name, then `Unknown`. |
| `GET /api/pumps/:id/dispenses` | Supports `cycleNumber` and date-range filters; returns matching records through cursor pages, newest timestamp first. |

Dispense detail/trace metadata and paginated raw-sample endpoints are also
available. Sample pagination limits each response, never the number of points
loaded for a selected trace. The current file store reads and verifies the whole
dispense object for each sample page; it does not support partial file reads.
