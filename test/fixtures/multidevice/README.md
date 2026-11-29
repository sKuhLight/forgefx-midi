# Multi-device coverage ledger (C16 fixture)

`coverage-matrix.json` is a **verbatim copy** of the campaign ledger
`fas-re/sysex-evaluation/multidevice/core/coverage-matrix.json`
(schema `multidevice-core/coverage-matrix/1`, generated 2026-11-29 by W-CORE).

| | |
|---|---|
| source sha256 | `b991f10581a87e638019e968556c1d19e1f3dbcd3d532e42b66f95153e3b660e` |
| checked-in sha256 | `b991f10581a87e638019e968556c1d19e1f3dbcd3d532e42b66f95153e3b660e` |
| checked in by | package 19 (C15/C16 governance gates); updated by package 21 (AM4 crediting), package 22 (FM3 reconciliation), package 23 (FM9/III/AM4/VP4 reconciliation), package 27 (VP4 preset-dump READ crediting) and package 28 (line-ending canonicalisation only) |

## Package 28 — cross-platform line-ending contract (hash re-pin, no value change)

The two checksums above were previously the sha256 of a **CRLF** working-tree
copy, which is why the Linux CI run failed on the provenance case and the vendored
schema. The repository now ships a root `.gitattributes`
(`* text=auto eol=lf`, `*.json text eol=lf`, `*.ts text eol=lf`, `*.syx binary`),
and the files were renormalised with `git add --renormalize`. **The ledger values
did not change by one byte** — only `\r` was removed, so the hashes are now the
LF-canonical ones and match on Windows and Linux alike. The regression suite also
asserts the fixture contains no CR, so a stale CRLF checkout is reported as a
checkout problem rather than a ledger change. Full evidence (root cause, the
`.gitattributes` contract, the LF hashes and the gate output):
`docs/multidevice/core/PACKAGE28-REPORT.md`.

## Package 27 — VP4 preset-dump READ rows credited

Package 27 wires the VP4's missing READ-side shared-core ops into its device
adapter and pins them offline (`src/devices/gen3/vp4Reads.ts`,
`test/gen3/vp4/adapter-reads.test.ts`). One accounting consequence follows:
the four stored-preset READ rows were graded `recognized-not-enabled` while
`VP4_DESCRIPTOR.reader.dumpStoredPresetBinary` already sent the model-0x14
`fn=0x03` request and collected the `0x77`/`0x78`/`0x79` chain through the
shared reader — AM4-VP4 §5.2 grades the true status "exposed but unvalidated".

| VP4 headline | before | after |
|---|---:|---:|
| `discovered` | 50 | 50 |
| `implemented` | 2 | **6** |
| `qualified` (physical 6) | 0 | 0 |
| `implementedAndQualified` | 0 | 0 |
| `libraryRecognizedNotEnabled` | 41 | **37** |
| `physicalAndSemanticKnown` | 0 | 0 |

- **Rows moved (4):** `func:0x03`, `func:0x77`, `func:0x78`, `func:0x79` —
  `recognized-not-enabled` → `implemented-but-incomplete`. The universe stays
  **50** rows and every `facets` object is untouched (`facetCounts.vp4` is
  byte-identical to package 23).
- **Why `implemented-but-incomplete` and not a qualified grade:** the request
  frame is pinned (`F0 00 01 74 14 03 hi lo 00 cs F7`) and the reply chain is
  collected, but there is **no VP4 dump capture**. The stored-dump **BODY** for
  model `0x14` stays gated — `getProfile(0x14)` refuses, so no
  `decodeGen3PresetDump` claim is made for VP4.
- **Not promoted:** the other 37 `recognized-not-enabled` VP4 funcs keep their
  pinned grade (no cited builder in §5.2), all 7 `confirmed-unsupported` rows
  keep theirs, and nothing moved from `unknown` (there are none on VP4).
- **No facet moved,** so the campaign's single physical-qualification facet
  (`am4:func:0x1F`) is still the only one, and `writesQualified` stays `false`.

**Provenance** (top-level `provenance` object in the artifact):

```json
{
  "implementationCommit": "3f1f377 + P27",
  "specRevision": "AM4-VP4-INTEGRATION-SPEC.md §5.2 (2026-11-29) + PACKAGE27-REPORT.md (VP4 read-side adapter wiring)",
  "generatorRevision": "manual-reconcile-P27",
  "evidenceBaseline": "facets pinned @ P19 (P27 changes no facet); VP4 impl re-derived from src @ P26 3f1f377 plus the P27 read wiring (src/devices/gen3/vp4Reads.ts, test/gen3/vp4/adapter-reads.test.ts)"
}
```

## Package 23 — FM9/III/AM4/VP4 coverage reconciliation

Package 23 applies the reviewed operation-coverage audits
(`FM9-III-INTEGRATION-SPEC.md` §4, `AM4-VP4-INTEGRATION-SPEC.md` §5, both 2026-11-29)
to the four devices package 22 left untouched. Accounting only: no wire/codec source
changed, and the FM3 rows are bit-for-bit what package 22 left.

| headline | AM4 before | AM4 after | VP4 before | VP4 after | FM9 | III |
|---|---:|---:|---:|---:|---:|---:|
| `discovered` | 49 | 49 | 50 | 50 | 16 | 23 |
| `implemented` | 7 | **10** | 1 | **2** | 14 | 17 |
| `qualified` (physical 6) | 0 | **1** | 0 | 0 | 12 | 5 |
| `implementedAndQualified` | 0 | **1** | 0 | 0 | 1 | 2 |
| `libraryRecognizedNotEnabled` | 0 | 0 | 42 | **41** | 26 | 26 |
| `physicalAndSemanticKnown` | 0 | 0 | 0 | 0 | 7 | 2 |

### AM4 — the L1/L2 ledger defects

- **L1 double count.** `func:0x01` was `missing` while `param:*` was `implemented`,
  although the two rows describe **the same wire slot** — fn 0x01 *is* the parameter
  plane. The fn-0x01 row is now `implemented-but-incomplete`, i.e. the same grade as
  `param:*`: the builders (`src/am4/setParam.ts`) and the read envelope
  (`src/am4/readFrame.ts`) are real and tested, and leaving one of the pair at
  `missing` was the ledger's own contradiction. The ledger counts rows, so both
  rows are credited; the double count remains a modelling artefact, not a claim
  that AM4 has two parameter planes.
- **L2a `func:0x03`** was `missing` despite shipped, capture-byte-exact
  dump-request builders (`buildRequestActiveBufferDump`, `buildRequestStoredPresetDump`
  in `src/am4/setParam.ts`; goldens `test/am4/setparam.test.ts`): →
  `implemented-but-incomplete`.
- **L2b `func:0x1F`** was `missing` despite the HW-validated atomic read: →
  `implemented-and-qualified` **and** `physical-qualification: 6`. See below.
- **Namespace traps kept unpromoted.** `func:0x12` (mode switch at top level) and
  `func:0x1B` stay `missing`: the implemented read-name (`0x12`) and save (`0x1B`)
  are **actions inside fn 0x01**, a different namespace — the top-level rows are
  genuinely not implemented. Crediting them would have been a false promotion.
- The 36 remaining live slots (`0x08`, `0x0A`-`0x0E`, `0x10`-`0x14`, `0x19`,
  `0x43`, `0x47`, `0x51`-`0x53`, `0x5D`-`0x62`, `0x6A`-`0x6C`, `0x71`-`0x76`,
  `0x7A`-`0x7C`) stay `missing` — handler bodies are still blocked.

### AM4 `func:0x1F` — qualified on a real receipt (the one facet this package moves)

`implemented-and-qualified` was used **only** because the receipt is concrete and
in-repo, not because the spec asserted it:

- `src/devices/am4/descriptor.ts:179-194` — "hardware-validated **53/53** across
  **17** audio blocks (Session 122 amp probe + 2026-05-22 all-blocks probe)";
- `src/devices/am4/shared/readOps.ts:163-202` — the HW-AM4-FN1F probe note and the
  `readAllParams` implementation (0x74/0x75/0x76 triple);
- `test/am4/setparam.test.ts:229-240` — GET_ALL_PARAMS goldens from that probe.

The row therefore gained `physical-qualification: 6` (the only facet change in the
package), `am4.facetCounts` gained `physical-qualification {6:1}`, and
`am4.qualification` no longer denies its own receipt (`physicalValidated: true`,
scope = the fn-0x1F atomic read). No other AM4 row gained a physical grade, and
`writesQualified` stays `false` — no write row carries a `captured-behaviour`
facet. `physicalAndSemanticKnown` stays 0 because 0x1F's `semantic` facet is 0
(chunk-position → paramId mapping is still pinned as unknown).

### VP4 — one re-label, nothing deleted

`func:0x01` moves `recognized-not-enabled` → `implemented-but-incomplete`. It is the
length-header parameter plane `param:*` already credited and that the shipped codec
targets (`src/gen3/vp4/setParam.ts`, fn-0x01 SET frame decoded byte-exact from two
community captures; `set_param` is in `write_allowlist`, codec override installed
for model byte 0x14). Unqualified on purpose: community captures, no library
receipt. `libraryRecognizedNotEnabled` 42 → 41 is the same single row moving
buckets — the universe is still 50 rows. Every other VP4 func keeps its pinned
grade; §5.2 gives no cited builder for them.

### FM9 + Axe-Fx III — verified, unchanged

Both reviewed §4 tables were applied row by row and **every** op they credit already
carries exactly that grade, so nothing moved. All **37 FM9** and **23 III** `unknown`
rows stay `unknown`: the editor adds no wire coverage and there is no new evidence,
so no `unknown` was promoted to `supported`/`implemented`. Their headlines, facets
and anchors are untouched.

**Provenance** (top-level `provenance` object in the artifact):

```json
{
  "implementationCommit": "f789382",
  "specRevision": "FM9-III-INTEGRATION-SPEC.md §4 + AM4-VP4-INTEGRATION-SPEC.md §5 (2026-11-29)",
  "generatorRevision": "manual-reconcile-P23",
  "evidenceBaseline": "facets pinned @ P19 except AM4 func:0x1F physical-qualification (HW-AM4-FN1F, 2026-05-22); impl re-derived from src @ f789382"
}
```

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
`npx tsx test/core/registry/coverage-regression.test.ts`. The hash is over the
**LF-canonical** bytes (`.gitattributes` `eol=lf`), so copy the source file as-is
rather than through a CRLF-converting editor. Any metric growth needs an
evidence line in the test's `COVERAGE_GROWTH_EVIDENCE`; do not raise the floor to hide
an unexplained change, and never delete an `unknown` row to improve a ratio
(`countingRules.unknown_is_not_zero`).
