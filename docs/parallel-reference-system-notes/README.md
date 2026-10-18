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
reference. Trace storage exists; a separate saved comparison model is not implemented.
Numerical similarity scoring is deferred. Selecting and overlaying stored traces
does not require defining a new DC calculation yet.
