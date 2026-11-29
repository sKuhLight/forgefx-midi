# Multi-device coverage ledger (C16 fixture)

`coverage-matrix.json` is a **verbatim copy** of the campaign ledger
`fas-re/sysex-evaluation/multidevice/core/coverage-matrix.json`
(schema `multidevice-core/coverage-matrix/1`, generated 2026-11-29 by W-CORE).

| | |
|---|---|
| source sha256 | `60904a1a21991f34361f8cea788e2d8d1fa03ce81b67051977725c2fbbe268c0` |
| checked-in sha256 | `60904a1a21991f34361f8cea788e2d8d1fa03ce81b67051977725c2fbbe268c0` |
| checked in by | package 19 (C15/C16 governance gates) |

It is a **ledger, not a scoreboard**. `test/core/registry/coverage-regression.test.ts`
reads it and:

- recomputes every per-device headline metric the artifact defines, and the facet tally,
  from the operation rows (so a hand-edited headline fails);
- compares those metrics against a checked-in **floor** — a metric below its floor is a
  regression; a metric above it must be accompanied by an entry in
  `COVERAGE_GROWTH_EVIDENCE` (device + metric + citation), so growth is documented;
- requires every `confirmed-unsupported` row to resolve to a registry
  `confirmed-unsupported` entry with an `unsupportedBasis`;
- forbids an operation that is `implemented-*` from being explicitly `unknown` /
  `discovery-blocked`, and requires every implemented operation to map to a shipped
  builder/parser surface (a declarative op contract or an anchored module; every
  `implemented-and-qualified` row must additionally name an exported symbol);
- cross-checks the registry and the ledger operation by operation, with two named
  reconciliations (presence known, semantics unresolved) and an explicit
  out-of-universe list for registry entries the SPEC-v2 universe does not enumerate.

## Updating the fixture

Copy the new artifact, update the sha256 row above, re-run
`npx tsx test/core/registry/coverage-regression.test.ts`. Any metric growth needs an
evidence line in the test's `COVERAGE_GROWTH_EVIDENCE`; do not raise the floor to hide
an unexplained change, and never delete an `unknown` row to improve a ratio
(`countingRules.unknown_is_not_zero`).
