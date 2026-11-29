# Multi-device coverage ledger (C16 fixture)

`coverage-matrix.json` is a **verbatim copy** of the campaign ledger
`fas-re/sysex-evaluation/multidevice/core/coverage-matrix.json`
(schema `multidevice-core/coverage-matrix/1`, generated 2026-11-29 by W-CORE).

| | |
|---|---|
| source sha256 | `03361145890c7bdc6fa22f2a08ce287534a72a6e276ee252732803c1142c204a` |
| checked-in sha256 | `03361145890c7bdc6fa22f2a08ce287534a72a6e276ee252732803c1142c204a` |
| checked in by | package 19 (C15/C16 governance gates); updated by package 21 (AM4 crediting) and package 22 (FM3 reconciliation) |

## Package 22 — FM3 coverage reconciliation (`FM3-COVERAGE-RECON.md`)

Package 22 applies the reviewed FM3 audit (`fas-re/sysex-evaluation/multidevice/core/FM3-COVERAGE-RECON.md`,
2026-11-29) to the ledger: **only the per-row `impl` string and the FM3 headline change**.
Every `facets` object stays exactly as pinned by package 19, so `facetCounts.fm3` is
unchanged (including `api` `{4:17, 5:21}`) and `qualified` stays 37.

| FM3 headline | before | after |
|---|---:|---:|
| `discovered` | 120 | 120 |
| `implemented` | 38 | **100** |
| `qualified` (facet `physical-qualification` 6) | 37 | 37 |
| `implementedAndQualified` | 21 | **18** |
| `libraryRecognizedNotEnabled` | 10 | **16** |
| `physicalAndSemanticKnown` | 30 | 30 |

Bucket tally after the reconciliation: `implemented-but-incomplete` 80,
`implemented-and-qualified` 18, `implemented-but-incorrect` 2,
`recognized-not-enabled` 16, `missing` **4** (`func:0x46`, `func:0x01/sub:0x1C`,
`sub:0x3B`, `sub:0x4B` — the four clean negatives in spec §8).

**The IAQ number goes DOWN on purpose — it is an over-claim correction, not a
capability loss.** 12 rows were over-claimed as `implemented-and-qualified`:

- 4 with **no receipt at all**: `func:0x43` and `sub:0x28` (physical 0),
  `func:0x13` and `sub:0x09` (physical 3);
- 1 **documented-wrong**: `sub:0x16`, whose symbol anchor named the `func:0x0B`
  builder (`buildSetChannel`) instead of the `0x16` stub
  (`buildSetChannelNativeUnverified`);
- 7 **write-only rows with no write receipt**: `func:0x10`, `func:0x11`,
  `sub:0x24`, `sub:0x26`, `sub:0x27`, `sub:0x32`, `sub:0x52` — the matrix's own
  `qualification` note says "writes are 0 device-qualified".

The same audit credits 9 read codecs that already carry a physical-6 receipt
(`sub:0x1F`, `sub:0x20`, `sub:0x21`, `sub:0x2C`, `sub:0x2E`, `sub:0x31`,
`sub:0x4C`, `sub:0x4D`, `sub:0x9B`), so the net IAQ delta is 21 → 18
(21 − 12 + 9). No row left `implemented`; nothing was padded back to 21.

**Provenance** (top-level `provenance` object in the artifact):

```json
{
  "implementationCommit": "d66c839",
  "specRevision": "FM3-COVERAGE-RECON.md 2026-11-29",
  "generatorRevision": "manual-reconcile-P22",
  "evidenceBaseline": "facets pinned @ P19; impl re-derived from src @ d66c839"
}
```

FM9 / Axe-Fx III / AM4 / VP4 rows were **not touched** by this package. The
registry entry for FM3 `sub:0x9F` was moved from `unknown` to `supported` in the
same change (C-01 resolved by U2 round 2), and its now-stale entry left
`PRESENCE_VS_SEMANTICS` in the regression suite.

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
