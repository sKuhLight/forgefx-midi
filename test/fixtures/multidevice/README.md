# Multi-device coverage ledger (C16 fixture)

`coverage-matrix.json` is a **verbatim copy** of the campaign ledger
`fas-re/sysex-evaluation/multidevice/core/coverage-matrix.json`
(schema `multidevice-core/coverage-matrix/1`, generated 2026-11-29 by W-CORE).

| | |
|---|---|
| source sha256 | `294cff362485c5e31b2f420a95f505be064e4caca3959f2b13fca789e0ac56ff` |
| checked-in sha256 | `294cff362485c5e31b2f420a95f505be064e4caca3959f2b13fca789e0ac56ff` |
| checked in by | package 19 (C15/C16 governance gates); updated by package 21 (AM4 crediting) |

## Package 21 — AM4 preset-dump and firmware crediting

Package 21 corrects an accounting inconsistency: the AM4 `func:0x77`/`0x78`/`0x79`
(preset-dump header/chunk/footer) and `func:0x7D`/`0x7E`/`0x7F` (firmware
header/block/finalize) rows were marked `missing`, although dedicated, tested
codecs exist (`src/am4/presetDump.ts`, `src/am4/firmware.ts`; tests
`test/am4/presetdump.test.ts`, `test/am4/firmware.test.ts`). The identical
Axe-Fx III ops (`func:0x03` preset dump, `func:0x7D`/`0x7E`/`0x7F` firmware) are
credited `implemented-but-incomplete`, so the AM4 rows now use the same grade and
the same facet object as their III counterparts.

- AM4 `headline.implemented` 1 → 7 (`param:*` + the six credited funcs). No other
  headline metric changes: `qualified`/`implementedAndQualified` stay 0 (AM4 has
  zero hardware captures — no `physical-qualification` grade is added), and
  `discovered` stays 49.
- AM4 `facetCounts` recomputed from the rows: `api` {4:7}, `discovery`
  {3:43, 5:6}, `firmware-evidence` {3:40}, `semantic` {0:39, 3:1},
  `transfer-state-machine` {5:6}, `wire-format` {3:1, 5:6}, `codec` {3:1}.
- VP4 is unchanged: it has no preset-dump or firmware func codec
  (`firmwareModelNames.ts` is a name vocabulary, not a frame codec), so its
  `implemented: 1` (the `param:*` plane) remains the honest count.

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
