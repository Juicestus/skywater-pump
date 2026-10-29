# Pump and portal references

- Pump DC compares a dispense with its original hardware reference.
- Portal comparisons overlay stored dispenses without changing pump DC or configuration.
- Each pump/cycle pair identifies one dispense. Portal references retain its dispense ID, recipe, and timestamp; saved versions have their own reference/version IDs.
- Saved portal reference versions contain immutable JSON snapshots. They remain readable if the source CSV changes or becomes unavailable; JSON trace copies are not required for ordinary bridge captures.
- Original pump reference traces are not yet linked.
