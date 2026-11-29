# PACKAGE 28 — cross-platform CI unblock

Branch `feature/gen3-campaign-impl` (HEAD before this package: `d5bbe7d`).
Worktree: `.wt-gen3-campaign-impl`, Windows. Linux evidence was gathered on the
same files through WSL (`/mnt/c/...`), and the full gate is re-run on Linux by
the orchestrator (CI job `build-test`, `runs-on: ubuntu-latest`).

The branch passed on Windows and failed CI run `46296593800` on Linux. Three
independent root causes were confirmed; none of them was a protocol, codec or
coverage **value** problem. This package fixes all three and removes the
environment dependence instead of papering over it:

| # | Root cause | Effect on Linux | Fix |
|---|---|---|---|
| 2 | tests hand-built Windows paths (`/` → `\`) | anchored modules / governance suites reported missing | POSIX segments passed to `path.join` |
| 3 | no `.gitattributes`; `core.autocrlf=true` | CRLF-derived sha256 constants mismatched the LF checkout | repo-level LF contract + renormalise + LF hashes |
| 5 | `operationKey` bounded the sub-op at 0x7F | real 14-bit sub-ops (0x9B/0x9F/0xA0) rejected | 14-bit sub bound, matching `operationKeys.ts` |
| 6 | device scope stripped before the availability lookup | an FM3-scoped key answered by the FM9 profile | scope is enforced; mismatch throws |

Nothing touched: `.claude/`, ForgeFX, Axis, any wire/codec byte, any device
golden, any coverage-matrix value, the coverage floors, or the governance /
no-FM3-leak / import-graph gates. No version bump.

---

## Finding #2 — platform path bug (the Linux `case 6` + governance failures)

### Root cause

Both suites built a Windows path by hand and then passed it to `path.join`:

- `test/core/registry/coverage-regression.test.ts:459`

  ```ts
  const path = join(REPO, module.split('/').join('\\'));
  ```

  On Windows the `\` is a separator, so `join` sees one extra segment and the
  file resolves. On Linux the segment is a literal file name containing
  backslashes (`src\gen3\common\telemetry.ts`), which does not exist. `sourceText`
  then returns `''` and **every** anchored module reports
  `anchored module … does not exist`, so coverage case 6 fails.

- `test/core/registry/governance-gates.test.ts:52`

  ```ts
  if (!existsSync(join(REPO, suite.file.split('/').join('\\')))) missing.push(...)
  ```

  Same construction: on Linux all 13 governance suite files are reported
  missing, so the gate fails.

### Fix

Pass the POSIX segments to `join` and let it choose the platform separator:

```ts
const path = join(REPO, ...module.split('/'));           // coverage-regression
if (!existsSync(join(REPO, ...suite.file.split('/'))))   // governance-gates
```

### Audit for the same pattern

A repo-wide search for `split('/').join('\\')` / `join('\\')` finds only those
two sites; both are fixed. Two other suites normalise **the other way** and are
correct on both platforms, so they were deliberately left alone:

- `test/core/registry/no-fm3-leak.test.ts:64` and
  `test/core/registry/import-graph.test.ts:46` use
  `full.slice(SRC.length + 1).split('\\').join('/')` to produce POSIX-relative
  ids. On Linux `split('\\')` is a no-op, so the result is already correct.

### Verification

```
--- POSIX path resolution (what the fixed code does) ---
fixed join: src/gen3/common/telemetry.ts EXISTS
fixed join: governance suite file EXISTS
--- the old bogus backslash literal, as the unfixed code produced it ---
backslash literal path: DOES NOT EXIST (the Linux failure)
```

---

## Finding #3 — the line-ending / hashing contract

### Root cause

There was no `.gitattributes` and `core.autocrlf=true`. The index blobs were
already LF, but every Windows working-tree copy was CRLF — and the two pinned
`sha256` constants had been computed from those **CRLF** working copies:

| artefact | old constant (CRLF bytes) | actual index/checked-in bytes | LF constant |
|---|---|---|---|
| `test/fixtures/multidevice/coverage-matrix.json` | `635e0284…3f94b` (107,348 B, 4,551 CR) | LF, 102,797 B | `b991f105…3b660e` |
| `src/core/protocol/registry/capability-registry.schema.json` | `d2de18e3…4d70b` (31,079 B, 702 CR) | LF, 30,377 B | `f0bb744a…a31656` |

So Windows matched and every Linux checkout (which has no CRLF conversion)
failed the provenance case and the vendored-schema check. This was a **hash of
the checkout, not of the artifact**.

### The contract (new, repository root)

`.gitattributes`:

```gitattributes
# Line-ending contract (PACKAGE 28).
#
# The repository is canonical LF everywhere: the index, the working tree on
# every OS, and therefore every content hash pinned by a test (see
# test/core/registry/coverage-regression.test.ts and schema.test.ts) are
# computed over LF bytes. Do not rely on core.autocrlf for this — a personal
# `core.autocrlf=true` must not change the bytes a hash is taken over.
#
# Text files are normalised to LF in the index and checked out as LF on all
# platforms (Windows included). Adding a new text format? Add its pattern here.
* text=auto eol=lf

*.ts text eol=lf
*.json text eol=lf
*.md text eol=lf
*.yml text eol=lf
*.yaml text eol=lf
*.sh text eol=lf
*.css text eol=lf
*.html text eol=lf
*.txt text eol=lf
.gitignore text eol=lf
.gitattributes text eol=lf
LICENSE text eol=lf
NOTICE text eol=lf

# SysEx captures are raw device bytes: never normalise, never diff as text.
*.syx binary
```

Applied with `git add --renormalize -- . ':(exclude).claude/**'` (the `.claude`
working-tree modifications are pre-existing and were deliberately left
unstaged). Renormalisation changed **exactly one** index blob:
`scripts/gen-editor-layouts.ts`, which had been committed with CRLF and is seen
as binary by git because of intentional NUL separators inside template strings
(`export const … = \`${a}\0${b}\``). Proof that it is EOL-only:

```
$ git diff --cached --numstat -- scripts/gen-editor-layouts.ts
1041  1041  scripts/gen-editor-layouts.ts
content equal (ignoring CR): true
```

Everything else in the index was already LF, so the renormalisation is a no-op
for the rest of the tree.

### The two hashed files

`coverage-matrix.json` and `capability-registry.schema.json` were refreshed from
their index blobs so this Windows working copy is LF too. The constants are now
the LF hashes, computed from the canonical bytes, and both suites assert the
contract explicitly:

```ts
assert(!bytes.includes(0x0d), 'the coverage ledger is not LF — … re-checkout the file');
const sha = createHash('sha256').update(bytes).digest('hex');
```

A stale CRLF checkout is now reported as a **checkout** problem, not as a
mystery ledger change.

### Why this is not a blind hash bump

- The ledger's JSON is **deep-equal** to `HEAD` (`JSON.parse` comparison), and
  the LF-normalised bytes equal the `HEAD` blob exactly. Not one value, id,
  facet or headline moved.
- The vendored schema's JSON is deep-equal to `HEAD` as well.
- The old constants were reproduced exactly by CRLF-normalising these same
  files; the new ones are the LF blobs (`git cat-file blob HEAD:<path>`).
- The hash check itself was not weakened — it gained a stricter EOL assertion
  and still hashes the raw checked-out bytes.
- `test/fixtures/multidevice/README.md` documents the contract and is re-pinned
  to the same LF hash.

### Verification on both platforms

```
Windows (Git Bash):
  ledger CR 0   sha256 b991f10581a87e638019e968556c1d19e1f3dbcd3d532e42b66f95153e3b660e
  schema CR 0   sha256 f0bb744ac940ae30b8f2cf327de9831535dd0b2551b1247af0697b79bea31656

Linux mount (WSL):
  ledger CR count: 0
  ledger sha256:  b991f10581a87e638019e968556c1d19e1f3dbcd3d532e42b66f95153e3b660e
  schema CR count: 0
  schema sha256:  f0bb744ac940ae30b8f2cf327de9831535dd0b2551b1247af0697b79bea31656
```

`git check-attr` confirms `text: set, eol: lf` for both hashed files and
`.ts`/`.json` sources, and `text: unset` for `*.syx`.

---

## Finding #5 — `operationKey` used a 7-bit bound for a 14-bit field

### Root cause

`src/core/protocol/registry/index.ts` (old lines 117/124/146):

```ts
if (!Number.isInteger(func) || func < 0 || func > 0x7f) throw …
if (!Number.isInteger(sub) || sub < 0 || sub > 0x7f) throw …
```

The external top-level function is indeed one 7-bit frame byte, but the func-1
sub-op is the **14-bit field at bytes 6-7** — logical `0x9B` travels as
`1B 01`, and `0x81`, `0x9F`, `0xA0` are equally ordinary. `operationKeys.ts`
already used `MAX_SUB = 0x3fff`, so `operationKey('func1_sub', 0x01, 0x9B)`
threw while `normalizeOperationId('func:0x01/sub:0x9B')` and the FM3 profile
entry `func:0x01/sub:0x9B` (CPU-mute poll) both existed.

### Fix

Same boundaries as `operationKeys.ts`, no wider:

```ts
const MAX_FUNC_BYTE = 0x7f;   // frame byte 5
const MAX_SUB_FIELD = 0x3fff; // 14-bit sub field, bytes 6-7

function assertFuncByte(func: number, where: string): void { … }
function assertSubField(sub: number, where: string): void { … }
```

`operationKey` uses them for both namespaces (the func byte stays 7-bit even in
a sub key). `normalizeOperationId` widened its flat/legacy sub patterns from two
hex digits to `{1,4}` and rejects anything above `0x3FFF` instead of minting a
dead key. The bare-number path keeps the 7-bit bound: a number is only ever a
top-level wire function.

`hex2` already grows naturally (`0x9B` → `9B`, `0x3FFF` → `3FFF`), so **no
existing key string changed**. Verified across every availability table:

```
availability keys checked: 73 | top-level: 56 | sub-op: 15
mismatches: 0
legacy non-wire func key (kept by normalize): func:0xCE
```

The one non-wire key, `func:0xCE`, is the legacy AM4 pseudo-block vocabulary
entry; it still normalises to itself, and the wire-correct builder remains
`operationKey('pseudo_block', 0xCE) === 'pseudo:0xCE'`.

### Regression cases added (`test/core/registry/registry.test.ts`)

- `0x81`, `0x9B`, `0x9F`, `0xA0`: key `func:0x01/sub:0x…`, plus round-trip
  through `func:…`, legacy `0x01/sub:…` and canonical `sub:0x01/0x…`.
- `0x9B` key resolves the real FM3 entry (`supported`), and the `0x9F` key
  resolves identically to the hand-written flat id.
- Boundaries, last valid / first invalid: func `0x7F` / `0x80`, negative and
  fractional func; sub `0x3FFF` / `0x4000`, fractional sub; func `0x80` rejected
  even with a sub-op; `normalizeOperationId` rejects `sub:0x4000` in both the
  flat and legacy spellings.

---

## Finding #6 — device-scoped keys resolved against the wrong profile

### Audit result: a real bug, not a documentation gap

`normalizeOperationId` is profile-free by design: `toCanonicalOperationKey`
preserves `fm3|sub:0x01/0x9B`, then `canonicalToRegistryKey` strips the scope and
returns `func:0x01/sub:0x9B`. The profile-aware path (`describeAvailability` /
`availabilityOf`) then looked that flat key up in **whatever profile the caller
named**:

```
describeAvailability('fm9', 'fm3|sub:0x01/0x9B')  →  'supported'   // FM9 says unknown
```

That is precisely the cross-profile silent resolution the finding describes: an
FM3 answer to an FM9-scoped question.

### Fix

`lookup()` now checks the scope before flattening:

```ts
function assertScopeMatchesProfile(profile: DeviceProfile, reference: string): void {
  const scope = DEVICE_SCOPE.exec(reference.trim())?.[1];
  if (scope === undefined || scope === '*') return;         // unscoped / wildcard
  const matches = /^0x[0-9a-f]{1,2}$/i.test(scope)
    ? profile.modelByte.v === Number.parseInt(scope.slice(2), 16)  // '0x11|…'
    : profile.slug === scope.toLowerCase();                        // 'fm3|…'
  if (!matches) throw new OperationKeyDeviceScopeError(reference.trim(), scope, profile);
}
```

`OperationKeyDeviceScopeError` carries `scope`, `profileSlug` and
`profileModelByte` and states both identities in its message. Throwing — rather
than returning `undefined`/`unknown` — was chosen because the existing registry
contract already throws for a wrong device (`deviceProfile` throws
`UnsupportedModelError`, `deviceProfileBySlug` throws). A device-qualified key
pointed at another profile is a caller bug, not an unassessed operation.

Normalisation itself stays profile-free (and `command-keys` asserts that
`normalizeOperationId('fm3|sub:0x01/0x2E')` still bridges to the flat
vocabulary); only the lookup enforces the promise.

### Regression cases added

- Same id, two devices: `func:0x01/sub:0x9B` is `supported` on FM3 and `unknown`
  on FM9; the FM3-scoped key resolves on FM3, the FM9-scoped key on FM9.
- Cross-profile: `describeAvailability('fm9', 'fm3|sub:0x01/0x9B')` throws
  `OperationKeyDeviceScopeError` naming scope `fm3` and profile `fm9`.
- Model-byte scope: `0x11|…` resolves on model 0x11 and throws on model 0x12.
- Top-level divergence: AM4 `0x5D` is `supported`, VP4 `0x5D` is
  `confirmed-unsupported`, and an AM4-scoped key queried against VP4 throws.

---

## Test count

- Suites executed by `test/run-all.ts`: **174**, all passing (`All 174 test(s)
  passed.`) — unchanged; the new cases live inside an existing suite.
- `core/registry`: **15 → 18 cases** (+3: 14-bit sub-op contract, field
  boundaries, device scope).
- Unchanged case counts: `coverage-regression` 8, `governance-gates` 3,
  `schema` 6, `no-fm3-leak` 6, `import-graph` 4.
- `check-browser-safe` 18/18 entry points, `catalog:check` 8/8 files,
  `cache:check` PASS.

## Files changed

| file | change |
|---|---|
| `.gitattributes` | new LF contract (text `eol=lf`, `*.syx binary`) |
| `scripts/gen-editor-layouts.ts` | renormalised CRLF → LF (content identical) |
| `src/core/protocol/registry/index.ts` | 14-bit sub bound, widened normaliser, `OperationKeyDeviceScopeError`, scope guard |
| `test/core/registry/coverage-regression.test.ts` | POSIX `join`, LF hash, no-CR assertion |
| `test/core/registry/governance-gates.test.ts` | POSIX `join` |
| `test/core/registry/schema.test.ts` | LF hash, no-CR assertion |
| `test/core/registry/registry.test.ts` | 3 regression cases (#5 bounds/sub-ops, #6 device scope) |
| `test/fixtures/multidevice/README.md` | LF hashes + package-28 note |
| `docs/multidevice/core/PACKAGE28-REPORT.md` | this report |

---

## Gate — VERBATIM (Windows, build first)

Commands, exactly as run in the worktree:

```
npm run build
npm test
```

Exit codes: `BUILD_EXIT=0`, `TEST_EXIT=0`.

### `npm run build`

```
> forgefx-midi@0.4.3 build
> tsx scripts/gen-version.ts && tsc -p tsconfig.json && tsx scripts/copy-build-assets.ts

gen-version: src/version.ts = 0.4.3
  copied 14 file(s) from src/shared/lineage -> dist/shared/lineage
  copied 1 file(s) from src/core/fractal-shared/lineage -> dist/core/fractal-shared/lineage
  copied 2 file(s) from src/core/protocol/registry -> dist/core/protocol/registry
copy-build-assets: 17 file(s) mirrored.
```

### `npm test`

```
> forgefx-midi@0.4.3 test
> tsx test/run-all.ts && tsx scripts/check-browser-safe.ts && tsx scripts/export-catalog.ts --check && tsx scripts/cache-check.ts

PASS skeleton-smoke
PASS shared/checksum
PASS shared/packvalue
PASS shared/lineage-load
PASS shared/effectid (25 goldens)
PASS shared/identify (11 goldens)
PASS shared/firmware (10 cases)
PASS shared/firmwareTransfer (9 cases)
PASS shared/queryFunctions (9 cases)
PASS am4/setparam (39 goldens)
PASS am4/cabname (8 cab-name cases)
PASS am4/blocklayout (9 cases)
PASS am4/decode (6 cases)
PASS am4/presetBinary (14 cases)
PASS am4/presetDump (12 cases)
PASS am4/modifiers (6 cases)
PASS am4/firmware (7 cases)
PASS am4/describe (5 capture labels)
PASS am4/livePolls (13 candidates)
PASS am4/pollDecode (7 real-frame cases)
PASS am4/liveDecode (5 cases)
PASS am4/midiRegisters (12 cases)
PASS am4/tuner (7 real-frame cases)
PASS am4/channel (72 cases)
PASS am4/presetcontainer (14 cases)
PASS axe-fx-ii/setparam (18 goldens)
PASS axe-fx-ii/routing (25 goldens)
PASS axe-fx-gen1/setparam (3 goldens)
PASS axe-fx-gen1/readparam (2 goldens)
PASS axe-fx-gen1/patchdump (4 goldens)
PASS axe-fx-ii/annotation-coverage (67 goldens)
PASS axe-fx-iii/setparam (330 goldens)
  axe-fx-iii calibration coverage:
    catalog entries:           2216
    string-typed exempted:     16
    unit ≠ 'unverified':       2200/2200 (100%)
    numeric with range:        336/1423 (24%)
    enum with vocabulary:      82/777 (11%)
PASS axe-fx-iii/calibration
PASS axe-fx-iii/routing (36 goldens)
PASS axe-fx-iii/subactions (20 goldens)
PASS axe-fx-iii/readPolls (9 byte-identity cases)
PASS gen3/graphs (13 curve-channel cases)
PASS axe-fx-iii/gridlayout (6 goldens)
PASS modern-family/catalog (219 goldens)
PASS modern-family/boundcodec (3 model bytes, full surface)
PASS fm3/meters (17 cases)
PASS fm3/blockparams (10 live-FM3 preset goldens)
PASS fm3/preset-author-ir (1 offline round-trip)
PASS fm3/walkblocks-count (2 placed-block completeness cases)
PASS fm3/preset-synth-ir (1 full-body synthesis round-trip)
  [preset-synth-catalog] 28 families built from geometry+defaults; 1361 defaultRaw params read back byte-exact; 7 untemplated families correctly refused
PASS fm3/preset-synth-catalog (28 geometry families, catalog/defaults build)
  [gen3-synth-nonfm3] FM9: 9 blocks placed, 486 chA params byte-exact, geometry matched, validate ok
  [gen3-synth-nonfm3] Axe-Fx III: 9 blocks placed, 464 chA params byte-exact, geometry matched, validate ok
PASS gen3-synth-nonfm3 (2 devices: FM9 + Axe-Fx III full-body synthesis round-trip)
PASS fm3/routing-roundtrip (2 grid route-flag cases)
PASS modern-family/blockparams-cross (2 cross-device preset goldens)
  [default-raw] FM3: 1224 defaults, 1609 write→read-identity OK; float in-range 1187/1187 (100.0%), enum ordinal<count 406/406 (100.0%)
  [default-raw] FM9: 1255 defaults, 1602 write→read-identity OK; float in-range 1187/1187 (100.0%), enum ordinal<count 399/399 (100.0%)
  [default-raw] Axe-Fx III: 1469 defaults, 1864 write→read-identity OK; float in-range 1397/1397 (100.0%), enum ordinal<count 461/461 (100.0%)
PASS gen3/default-raw-roundtrip (3 models: FM3/FM9/III)
PASS fm3/telemetry (13 live-FM3 frame goldens)
PASS gen3/roster (6 projection goldens)
PASS gen3/preset-validate (4 cases)
PASS gen3/empty-slot (14 cases: empty preset slot + bounded Huffman tree)
PASS fm9/meters (17 cases)
PASS fm9/footcontroller (12 cases)
PASS fm9/modifiers (25 cases)
PASS axe-fx-iii/meters (17 cases)
PASS axe-fx-iii/footcontroller (13 cases)
PASS axe-fx-iii/modifiers (30 cases)
PASS axe-fx-iii/effect-ids (9 cases)
  vp4/setparam: 18 cases PASS
PASS vp4/setparam (18 goldens)
  vp4/structureblob: 19 cases PASS
PASS vp4/structureblob (19 goldens)
  vp4/correctness: 9 cases PASS
PASS vp4/correctness (9 cases: linear topology, grid refusal, device-true enums, catalog quarantine)
  vp4/adapter-reads: 17 cases PASS (structure-blob read + fn-0x01 read envelope + definition walk at model 0x14 + dump framing; writes/base codec untouched)
PASS vp4/adapter-reads (17 cases: structure-blob read, fn-0x01 read envelope + definition walk at model 0x14, preset-dump framing; writes untouched)
PASS gen3/discrete-overlay (9 cases)
PASS gen3/typename (8 goldens)
PASS gen3/channel-path (6 cases: 0x16 gated, func 0x0B is the channel write)
PASS gen3/params-ranges-agree (18 cases)
PASS gen3/enum-overlay-device-truth (11 cases)
PASS am4/internalFromDisplay (4 cases)
PASS axe-fx-ii/applicability (4 cases)
PASS shared/displayScale (5 cases)
PASS shared/sysexAssembler (8 inbound-fragment cases)
  core/registry: 18 cases PASS
PASS core/registry (18 cases: profiles, throw-on-unknown, topology union, availability)
  core/registry/schema: 6 cases PASS (5 devices validate)
PASS core/registry/schema (6 cases: JSON-Schema validation + generation drift)
  core/registry/no-fm3-leak: 6 cases PASS (5 static rules + negative controls)
PASS core/registry/no-fm3-leak (6 cases: 5 static rules — defaulted model byte, 4-row grid, FM3 catalogue import, FM3 wire fit, bare 0x11 compare)
  core/registry/import-graph: 4 cases PASS (no gen3<->am4 imports, registry references only)
PASS core/registry/import-graph (4 cases: no gen3<->am4 imports, registry references catalogues only)
  core/registry/coverage-regression: 8 cases PASS (ledger recompute, floor, unsupported bases, anchors, registry agreement, gap pins)
PASS core/registry/coverage-regression (8 cases: ledger recompute + floor + unsupported bases + implementation anchors + registry agreement + gap pins)
  core/registry/governance-gates: 3 cases PASS (governance suites registered, fixtures pinned)
PASS core/registry/governance-gates (3 cases: C8/C3/C4/C5/C15/C16 suites registered, fixtures pinned)
PASS gen3/common plane gate (5 cases: AM4 0x15 refused on the gen-3 fn-1 path, shared transfer plane intact)
PASS gen3/common command keys (6 cases: 13 namespace collisions + 9 device divergences, qualified keys)
PASS devices/smoke (7 descriptors, from dist)
  SKIP cache/records real-cache cross-check (FM3 .cache absent; set FORGEFX_MIDI_EDITOR_CACHE)
  cache/records: empty names accepted (later entries, table first entries, unused banks); float tails stay floats
  cache/records: section tags > 64 (first header included), names > 64 bytes and UTF-8 names walk
  cache/records: strict errors name section/record; a tolerant walk drops the damaged section whole and resumes (any tag order)
  cache/records: a tolerant walk of a clean buffer equals the strict walk
PASS cache/records (7 cases)
  cache/assign enum lists: 466/471 exact (mismatch 0, missing 5, non-special missing 0)
  cache/assign ranges: 1831/1831 agree (100.00%)
  cache/assign DELAY roster: 27 models, [0]='Digital Mono'
  cache/assign cab-IR banks: FACTORY 1=1024, FACTORY 2=1024, LEGACY=189 (all exact)
  cache/assign sections: 39 families mapped, 8 unmapped, 4 unmapped sections
PASS cache/assign (5 oracle cases)
  cache/assign-live: block-id space votes seeds to real blocks (AMP 20, CAB 30+31, MOD 40), no seed anchor leaks
  cache/assign-live: cache-tag space keeps exact seed-anchored mapping (byte path unchanged)
  cache/assign-live: a seeded family the vote cannot place throws (existence guard)
  cache/assign-live: mixed seed coherence (one anchor absent) still throws seed disagreement
  cache/assign-live: a vote tie goes to the section holding more of the family ids (no swap with a smaller sibling table)
PASS cache/assign-live (5 cases)
  cache/buildprofile: bytes-source and live-source data deep-equal (380678 JSON chars)
  cache/buildprofile: meta ok (recordCount=2494, source bytes|live, builtAt undefined)
  cache/buildprofile: model/firmware envelope + caller builtAt carried
  cache/buildprofile: oracle clear (enum 466/471, ranges 100.00%, DELAY 27)
  cache/buildprofile: tolerant bytes source drops the damaged section whole and reports it in meta.issues
PASS cache/buildprofile (5 cases)
  cache/am4: bytes and live data deep-equal (150666 JSON chars, 1279 records)
  cache/am4: seeds anchored — amp@10, drive@25, reverb@12, delay@13
  cache/am4: all 17 families mapped, 0 unmapped; section+count profile exact
  cache/am4: 8 range + 6 enum spot checks agree with shipped catalog
  cache/am4: agreement vs shipped catalog — ranges 333/369 (90.2%), enums 14/15 (93.3%)
PASS cache/am4 (6 cases)
  cache/livewalk: septet round-trips exact across 7-byte boundaries
  cache/livewalk: 14-bit param (body[4]/[5]) and sub (body[6]/[7]) splits compose
  cache/livewalk: tag 0x3a (fresh) and 0x00 (re-read) decode identically
  cache/livewalk: sentinels (tag 0x03/0x01) and non-func-0x01 frames decode to null
  cache/livewalk: enum walk bounded by declared count and hard-capped at 1024
  cache/livewalk: enum with non-zero step recovered as enum via 0x1f labels
  cache/livewalk: min!=0 enum walks raw-value subs min..max across the 128 boundary
  cache/livewalk: cnt==0 tag-0x40 past-end reply terminates the label walk
  cache/livewalk: a single dropped reply (no frame at all) near the tail is retried, not treated as end-of-list
  cache/livewalk: a persistently missing reply still bounds the retry and ends the walk
  cache/livewalk: AbortSignal stops the walk promptly
  cache/livewalk: pacing routes delays through the injected scheduler
  cache/livewalk: buildCache(live) deep-equals buildCache(bytes) (2224 records incl. 92 inner placeholders, 265 trailing empty rows unobservable, 326796 JSON chars)
  cache/livewalk: live build clears FM3 oracle (enum 466/471, ranges 100.00%, DELAY 27, cab 1024/1024/189)
  cache/livewalk: scale!=0 params are never 0x1f label-probed without a hint
  cache/livewalk: speculative label probes never start above sub 127 (A440 guard)
  cache/livewalk: real FM3 block-0 junk definitions are absent — no records, no 0x1f, early skip
  cache/livewalk: a captured continuous unit vetoes the enum heuristic (LOCUT 20..200 Hz)
  cache/livewalk: view-0x00 value frames (incl. interior-NUL padding) decode and recover the unit
  cache/livewalk: decodeReply returns a definition ONLY under the view-0x1c echo
  cache/livewalk: an interior-NUL 0x1f reply is not a label — a numeric float stays a float
  cache/livewalk: only the value view tolerates bytes after the first NUL — other views stay strict
  cache/livewalk: buildValueQuery frame bytes are pinned and the walk's unit read sends exactly that frame
PASS cache/livewalk (23 cases)
  cache/livewalk-replies: negative control — without a drain pause a late label shifts the roster
  cache/livewalk-replies: a late label reply is waited out — roster stays aligned, loss counted
  cache/livewalk-replies: a buffering host drains the straggler via LiveTransport.drain
  cache/livewalk-replies: the first label query is never retried (speculative probes stay one-shot)
  cache/livewalk-replies: lost definitions are retried; a silent slot is skipped and counted, never invented
  cache/livewalk-replies: a lost unit read (view 0x00) is retried
  cache/livewalk-replies: sentinel and end-of-list replies are final (no retry)
  cache/livewalk-replies: liveSource carries lost/recovered/unresolved counts into meta.walk
  cache/livewalk-replies: a device that never answers aborts the walk after 8 queries
  cache/livewalk-replies: a device frozen mid-walk aborts once the liveness re-read goes unanswered
  cache/livewalk-replies: addresses that stay silent on a live device count as silent addresses, not loss — the walk completes
  cache/livewalk-replies: silence at a block end does not carry into the next block (its retries still work)
  cache/livewalk-replies: a cut-short label list stays counted as loss, also when the definition silence of its block is proven
  cache/livewalk-replies: a device that freezes after a block’s silence was proven is still noticed (re-read every 32)
PASS cache/livewalk-replies (14 cases)
  cache/livewalk-slots: inner/leading empty slots kept as placeholder rows, trailing ones trimmed
  cache/livewalk-slots: long runs and runs with a sentinel/junk answer stay id-space gaps
  cache/livewalk-slots: an empty slot with a non-zero symbol id is empty — no 0x1f/0x00 probes, trimmed
  cache/livewalk-slots: the unused tail of a table ended by a no-payload reply is kept; without that end, or with a marker, silence or an over-long run, it is trimmed
  cache/livewalk-slots: FM3 live strides match the shipped sections 38/39 (was 20/39); 196 inner placeholders; only VOLUME differs (its table ends in an unused slot); 104 gap rows refused in sparse GLOBAL (stays 186)
  cache/livewalk-slots: placeholder-aware live build clears the FM3 oracle (ranges 1830/1830)
  cache/livewalk-slots: an answered-empty label list classifies float; labels → enum; no answer → guess stands
  cache/livewalk-slots: a zero-range table slot with no labels becomes the float placeholder row
PASS cache/livewalk-slots (8 cases)
  cache/livewalk-traffic: healthy device — 12588 queries + pauses byte-identical to the golden, the pre-rework walk's 1744 records (+125 placeholders)
  cache/livewalk-traffic: silent non-table addresses — walk completes with the same 1744 records (13322 queries, +5.8%, 1223 silent addresses, 33 short inner silent runs kept as loss)
PASS cache/livewalk-traffic (2 cases)
  cache/livewalk-bounds: block-1 pattern — 133 real records, stop run of 32 end markers (scale 0 and 128), counted into meta.walk (field omitted for older results; an inner marker slot still becomes a placeholder)
  cache/livewalk-bounds: junk at far ids is never queried; junk reusing the end-marker id is rejected when reached
  cache/livewalk-bounds: a transport that freezes above id 600 is never sent such a query (defaults, wide-open ceiling, hard bounds); the old run limit would have frozen it
  cache/livewalk-bounds: a repeated non-zero symbol id is a pseudo record (no record, label walk or unit read); id 0 stays valid
  cache/livewalk-bounds: min > max and near-zero float junk (below 1e-9) are rejected; an integer-bounded 150..18000 range and a 1e-6 step are kept
  cache/livewalk-bounds: full mode sends no write to a pseudo record or to a param above the block bound
  cache/livewalk-bounds: paramBoundByBlock wins over maxParamId both ways, a negative bound skips the block, a huge bound clamps to 16383
  cache/livewalk-bounds: default ceilings are 127 (read-only) and 511 (full); an explicit maxParamId still applies
  cache/livewalk-bounds: a known table size is walked without the stop run (sparse row at 216 kept), the stop run applies past it; a hard bound alone only caps
  cache/livewalk-bounds: rows a newer firmware appends past a known size (29 -> 32, 43 -> 44, 17 -> 21) are found, nothing above size - 1 + 32 or above a bound is queried
  cache/livewalk-bounds: known size is capped by maxParamId, a hard bound wins over it (truncates below, stop run above), a bound alone only caps
  cache/livewalk-bounds: NaN, Infinity and fractional option values are ignored as if absent (a negative integer bound still skips); a run limit below 1 or not an integer is the default 32, a non-finite maxParamId the mode default
  cache/livewalk-bounds: a transport that freezes above id 600 is never hit with exact known sizes and the default run; an over-large known size is held by a hard bound
  cache/livewalk-bounds: the stop run counts afresh at a known size — a table ending in empty slots gets a full lookahead (highest query size - 1 + 32) and an appended row at size + 4 is found
  cache/livewalk-bounds: a reused symbol id with a new body right after the last real param of a known table is a real param; same-body and end-marker reuses, reuses after a gap and outside a known size stay copies
  cache/livewalk-bounds: the default sweep covers blocks 0..160 only; an explicit block list or maxBlock reaches the effect tables above
PASS cache/livewalk-bounds (16 cases)
  cache/livewalk-hints: a non-zero-scale list is never label-probed without a hint; a fitting hint walks it (def, then labels from sub = min)
  cache/livewalk-hints: a hint with fewer values, another typecode, fractional bounds, a high first ordinal, over the cap, a fractional or out-of-range default, no typecode or a bad count sends no label query
  cache/livewalk-hints: a list grown 1..4 past its hint is walked only after a label display (one value read, before the labels); more growth never
  cache/livewalk-hints: a scale-0 list is walked exactly as before, hint or not
  cache/livewalk-hints: full mode writes no param with a hint entry (listed, unfitting or malformed), and still sweeps unhinted continuous ones
  cache/livewalk-hints: a hinted type list becomes the family roster and an enum range
  cache/livewalk-hints: enumHintsFromRanges keeps only enum rows with a usable count and an integer typecode
PASS cache/livewalk-hints (7 cases)
  cache/fullwalk: sweep classifies linear / log / custom (reliable) and flat (unreliable)
  cache/fullwalk: enum/label params are never swept (no SET frames issued to them)
  cache/fullwalk: restore SET issued with the classified-curve analytic inverse
  cache/fullwalk: reloadPreset fires once per swept block, never for a sweep-free block
  cache/fullwalk: reliable tapers thread into RangeDef (custom keeps taperPoints); unreliable/enum omit it
  cache/fullwalk: BuiltCache round-trips taper / taperPoints through JSON serialization
  cache/fullwalk: full mode without write hooks throws a clear error before any wire traffic
  cache/fullwalk: read-only mode ignores write hooks entirely (no writes, no taper, byte-identical records)
  cache/fullwalk: full-mode sweep progress reports through onProgress (param-sweep + cumulative tapers)
  cache/fullwalk: system/virtual blocks (1, 2, 3, 36) are walked read-only — no SET, no reload — while effect blocks are swept
  cache/fullwalk: a param whose original display is a word or unanswered gets no SET (no restore possible); numeric neighbours are still swept
  cache/fullwalk: full mode writes only the roster's placeable effect blocks (per model, by instance count); 0, 3..34, 35, 36, 190, 199, 200, past-count instances and roster-less models are read-only
  cache/fullwalk: once a SET went out, the block reload runs even on abort, a failing SET or a failing query (best effort; the walk keeps its own error); no SET, no reload
  cache/fullwalk: Looper, Tone Match, RTA and IR Player blocks stay read-only in full mode (blocks above 160 opted in); Resonator, Plex, Send and Return are swept
PASS cache/fullwalk (14 cases)
  cache/knobrule: typecode 0x52 floats (0.05..50, 0.5..500, 20..2000) derive display 0..10, linear, no unit
  cache/knobrule: ordinary floats, a 0x152 float and a 0x52-typed enum row are unchanged
  cache/knobrule: an observed unit or non-linear taper skips the rule whole; linear / uninformative sweeps do not
  cache/knobrule: editor-cache byte import and live walk derive the same knob rows
  cache/knobrule: CACHE_SCHEMA 1 stamped on bytes and live builds
  cache/knobrule: shipped 0x52 rows carry the rule with no unit and log defaults (15 pinned); 17 fresh FM3 rows match exactly
  cache/knobrule: device-true linear taper beats the log10 hint; log and untapered rows keep it
  cache/knobrule: FM3 descriptor maps the 0x52 knobs linearly (encode(5) = mid wire, decode(mid) = 5)
PASS cache/knobrule (8 cases)
  cache/record-from-row: FM3 — 1831 catalog rows round-trip through recordFromRow / rangeRowOf (0 enum-with-taper exceptions, 466 label lists)
  cache/record-from-row: FM9 — 1902 catalog rows round-trip through recordFromRow / rangeRowOf (23 enum-with-taper exceptions, 539 label lists)
  cache/record-from-row: Axe-Fx III — 2111 catalog rows round-trip through recordFromRow / rangeRowOf (29 enum-with-taper exceptions, 591 label lists)
  cache/record-from-row: 2489 real decoded FM3 records are a fixed point of row -> record -> row
  cache/record-from-row: float, multiplier, scale 0, enum (count, labels, ordinals from 1), unused slot
  cache/record-from-row: typecode-0x52 knob rule (0..10 linear, own bounds with a unit or a log taper) and isKnobRecord
  cache/record-from-row: unit (float and enum), linear / log / custom taper, flat and bare-knob rows (not derivable) stay nearest
  cache/record-from-row: record fields (t1/t2/x), count from labels, labels copied, rangeRowOf takes a raw record
  cache/record-from-row: the 52 enum-with-taper rows are the only exceptions of the round trip (recounted independently)
PASS cache/record-from-row (7 cases, catalog rows + real FM3 walk)
  SKIP cache/walkreplay (captures absent — set FORGEFX_MIDI_WALK_CAPTURES to the capture directory)
PASS cache/walkreplay (2 device captures)
  cache/fingerprint: 10 cases (goldens, f32 normalisation, catalog counts 1716/1791/2059 informative, bypass 34/35/39)
PASS cache/fingerprint (10 cases)
  cache/catalog-bridge: 39 families, 1716 informative rows, fp agreement 1654/1666 excluding PRESET (residue 12)
PASS cache/catalog-bridge (6 cases, FM3 catalog vs fw 12.0 walk profile)
  cache/redact: only user name bytes change (to "_"), factory tables, wire ids, size and offsets stay
  cache/redact: UTF-8 (incl. malformed), empty, 31- and 255-byte names are blanked byte for byte
  cache/redact: idempotent; output re-parses strictly with the same structure
  cache/redact: input that does not parse strictly is refused (WalkError)
  cache/redact: the post-check throws on tampered output (bytes, names, wire ids, size, structure)
  cache/redact: nameSpans absent unless asked (re-encoded FM3 walk equals the fixture); spans cover their names
  cache/redact: id rules (0xffff presets, 0xfff3..0xfffe user banks, 0xff00..0xffef unknown; factory 0xfff0..2 kept)
  cache/redact: committed FM3 walk -> 2 tables, 1024 names; AM4 walk -> preset names only
PASS cache/redact (8 cases)
  cache/header: major @0, minor @4, section count @0x2a; no build date when the field is zero
  cache/header: ASCII build date at 0x0a (NUL-terminated, or up to 0x2a); non-text → null
  cache/header: unknown header bytes are ignored
  cache/header: a buffer shorter than 0x2e bytes throws; exactly 0x2e and subarray views read
  cache/header: file-name version parsed; header vs file name catches a renamed file
  cache/header: header vs walk (section count, first section right after the header)
  cache/header: header version spelled like the device firmware ("13.0")
  cache/header: committed FM3 / AM4 walks re-encoded behind a header agree with it
PASS cache/header (8 cases)
  cache/profile-doc: FM3 fw 12.0 — deriveProfile(raw from bytes) equals buildCache(bytes) in every v1 field (+ section:4, section:53, section:56, section:58)
  cache/profile-doc: AM4 — deriveProfile(raw from bytes) equals buildCache(bytes); 1 user name table omitted
  cache/profile-doc: 2 user name tables omitted (2492 raw records); declared counts keep GLOBAL 187 / CABINET 110 (186 without)
  cache/profile-doc: contentSha256 = sha256(redacted bytes); header 12.0/45, id editor-cache@2026-11-22T10:00:00Z#0; meta format 2, derivedWith 0.4.3, derivedRevision 1 (needsRederive: 10 vectors)
  cache/profile-doc: tolerant source — issues and dropped section carried exactly like buildCache; strict rejects
  cache/profile-doc: live — deriveProfile(raw from walk) equals buildCache(live) incl. meta.walk (1869 records, 12572 queries)
  cache/profile-doc: size — byte + read-only live 1199 KiB (raw 727 KiB), byte + whole-table live 1277 KiB; both <= 2 MiB
  cache/profile-doc: assertNoUserTables passes a clean document, rejects a user table in raw / a user cab bank (no content in the message)
  cache/profile-doc: deriveProfile rejects a newer raw format, no sources, duplicate source ids
PASS cache/profile-doc (9 cases)
  cache/profile-sections: FM3 — 45 sections kept (39 family, 2 instance, 4 system as section:4/53/56/58 with rows + meta)
  cache/profile-sections: appended tag 60 — role new, 12 rows + labels under section:60, stride 12, non-blocking new-section gap; catalog families unchanged
  cache/profile-sections: without an inventory the 4 unassigned sections are unclassified (tables identical)
  cache/profile-sections: live-only — unassigned block 203 kept as block:203 (role unclassified, 12 rows)
  cache/profile-sections: signatures equal for instance sections, ignore labels, see range changes
  cache/profile-sections: inventories agree with the catalogs (FM3 45, FM9 49, III 57 sections) and the FM3 fixture
PASS cache/profile-sections (6 cases)
  cache/merge: 1120 device units attached to tuple-equal byte rows; altered rows (REVERB[1], FORMANT 4/5) get none
  cache/merge: byte rows keep kind + labels (DELAY 3/6 flipped live), stride (CHORUS 29 vs live 28), section meta, rosters, cab tables
  cache/merge: conflicts REVERB 1 (1/70 rows) and FORMANT 2 (> 10 % -> blocking disagreement); flips not counted
  cache/merge: live-full log taper attached to CABINET[33] (catalog knob rule: linear 0..10) and REVERB[3]; a read-only taper is ignored
  cache/merge: local editor cache beats a newer cloud one (rows, existence); the difference is a recorded conflict
  cache/merge: a source on another firmware is rejected (against each other and against the document key); unknown firmware passes
  cache/merge: standard (ids <= 127) + newer extended walk (DISTORT, CONTROLLERS, RESONATOR, LOOPER to 255) unioned — strides equal the byte ones, newest covering walk wins per id
  cache/merge: coverage — byte doc complete (no-units,no-tapers, high ids 110/110); live-only on 13.0: high-ids!,far-ids,blocks-above-160!,rosters!,no-tapers,no-cab-tables; on the catalog firmware: high-ids,far-ids,blocks-above-160,rosters,no-tapers,no-cab-tables
  cache/merge: walk losses and a bound hit block a live-only doc (counts + eids), not when the editor cache or a newer walk provides every family; a walk providing only an unknown block brings its losses back, not its bound hit on a byte-provided block; MULTITAP instance evidence 1/2 reported; a v1 doc reports non-blocking no-raw
  cache/merge: suspects listed per source; a suspect byte copy falls back to the non-suspect live copy; suspect copies raise no conflict (without suspects: REVERB 56 rows, disagreement)
  cache/merge: rosterDiff — appended, renamed (no shift), inserted / removed (shift), trailing whitespace ignored
  cache/merge: two read-only walks — REVERB 1/2 missing in the newer one come from the older, REVERB[3] from the newer
  cache/merge: capture order by instant (offsets, sub-seconds), not text; undated sources numbered #0/#1 by uniqueSourceIds (duplicates rejected otherwise)
  cache/merge: v1 docs from cloud / definitions file take their class from meta.origin; high ids without effect ids: 110 (= with effect ids; PRESET would add 49)
  cache/merge: real walk — bound hits 1@127,2@127,58@127,66@71; the 127-cap hits inside catalog tables raise no bound-hit (non-blocking high-ids on the catalog firmware, blocking on 13.0), REVERB's known-size ceiling blocks; without a reference table all 4 block
PASS cache/merge (15 cases)
PASS cache/typecode-rules (12 cases, FM3/FM9/III catalogs)
  cache/block-map: RESONATOR hidden — live block 162 confirmed to section 39 (39/39 rows to pid 127), 31 units attached, no block:162 family; unrestricted (parity option) the block goes to VOCODER
  cache/block-map: 2 enums read as floats still confirm (byte kind kept); probes of block 162 and of FDBKRET at 186 confirm alone
  cache/block-map: probe to pid 127 of a 150-row new section confirms (128/128); a scope claiming 140, or one altered row, does not
  cache/block-map: two identical sections 60/61 -> candidate [60, 61], block:203 kept
  cache/block-map: no editor cache — block 203 confirmed live-only as block:203 (read-only for consumers)
  cache/block-map: instances — blocks 162 and 163 both confirmed to section:39
  cache/block-map: bulk shape — stride 40 likely (channels at 160), ordinal out of bounds -> none, assigned sections ignored, twin strides -> candidates, FORMANT without an effect id likely to its section 21
  cache/block-map: kind flips equal, value counts not; 5 of 12 rows do not confirm, 8 rows (min 8) or a whole small table do; the walk must pass the section's end and find nothing there, or stop at its cap inside it; a bound hit or an unknown extent never confirms
  cache/block-map: a roster hint adds evidence to a confirmed block and stands alone as a roster entry
  cache/block-map: leave-one-out over 38 FM3 families — no block claimed by another family, no section taken by another family; 36 confirmed, INPUT/OUTPUT ambiguous instance sections; FORMANT without an effect id binds block 98 to its named family
  cache/block-map: 74 probes of catalog tables at block 250 / 178 — none given a family outside its span; a full block-address walk derives the same tables as buildCache(live); without block 162 the unrestricted vote misplaces RESONATOR@166, LOOPER@186, the restricted one nothing
  cache/block-map: identical unknown blocks 203/204 — one block:203 family (instance tags) live-only, both bridged to section:60 with the editor cache
  cache/block-map: inventory vote — 44 new tables at tag 60 (6 float-heavy, 38 near-copies of catalog tables) stay section:60 (role new, new-section gap), no family moves; without the inventory 6/6 float-heavy tables go to a catalog family
  cache/block-map: real walks — probes to the section's last pid (bound hit), into a longer table, or ending 3 ids past the section, and a block no scope lists: candidate; the exact table probed past its end: confirmed; FDBKSEND's 2-row section never confirms to the FDBKRET table, its own table does
  cache/block-map: spans — without a catalog the FM3 model's own effect ids place a block-address walk like the host's table; a host table that hides RESONATOR wins (also over the parity option); no table and no model: nothing assigned; instance limit keys case-insensitive, slugs ignored
  cache/block-map: identical tables — REVERB keeps its block although block 20 below it holds the same table (block:20); modifier copies 4..6 follow MOD; an INPUT copy at the unlisted tag 43 stays new (unrestricted: a third INPUT instance)
PASS cache/block-map (16 cases)
  cache/livewalk-scope: id list [40, 45, 300] beyond ceiling 20 — one query each + a re-read of 9, no neighbour, label or value query (never swept in full mode); ids at or below the ceiling, duplicates, fractions and out-of-range ids ignored
  cache/livewalk-scope: the list stops at junk, an end marker, a repeated symbol id, a straggler echoing another param, or silence (counted as such; the next id is never queried)
  cache/livewalk-scope: a device freezing on listed id 45 rejects the walk at the liveness re-read (no further id); abortOnSilence rejects at a silent listed or contiguous id (without it: an unresolved reply)
  cache/livewalk-scope: bound hits — last real 125 / 123 of ceiling 127 and 48 of hard bound 48 reported; 122 of 127 (5 ids off) and a short table not
  cache/livewalk-scope: fixture walk (1869 records, 12560 queries) equals its pinned golden, and is identical with empty / inert lists and the abort options
  cache/livewalk-scope: the guard passes in-scope queries (listed ids included) and refuses ceilings, caps, skipped / foreign blocks, other models and non-walk frames before the device; liveWalkScope records the planned ceilings and lists
  cache/livewalk-scope: abortOnImplausibleFrom 128 rejects at junk at 128 (and at a listed id), junk at 100 is skipped as before
PASS cache/livewalk-scope (7 cases)
PASS cache/share (12 cases, sanitizer + fact hash goldens)
PASS cache/spot-check (18 cases, target selection + read-only runner)
PASS editorLayouts (4 devices)
PASS visuals (16 cases: per-device role ids, required roles, strict layout narrowing, COMP/GATE/TREMOLO variants, CONTROLLERS, DELAY without layout, graph-slot keys, AMP Input/Output EQ)
PASS editorLayouts/families (7 cases)
PASS gen3/crossblock-effectid (10 cases)
PASS scripts/gen-editor-layouts (7 cases)
PASS convert/families (39 cases)
PASS convert/gen3-adapter (12 preset goldens)
PASS convert/adapters-shallow (3 adapters)
PASS convert/concept-coverage (147 cases)
PASS convert/lineage-index (14 cases)
PASS convert/engine (13 conversion cases)
  [convert/grid-eid] Axe3→FM3: 9 distinct-eid cells, 9 blocks landed, 7 connected; crc+validate ok
PASS convert/grid-eid (1 cross-device fm3 eid-assignment)
PASS convert/target-ranges (14 cases)
PASS convert/gen3-taper (7 cases)
PASS convert/enum-params (8 cases)
PASS shared/serial-close (3 cases)
PASS editorLayouts/page controls (10 cases)
PASS scripts/gen-editor-layouts page controls (9 cases)
PASS gen3/presetbody-grid-guard (4 cases)
PASS gen3/live-grid-shunt (3 cases)
PASS gen3/taper-decode (4 cases)
PASS gen3/block-state (6 cases: Scene Ignore + Bypass Mode per model)
PASS shared/septetStream (6 cases)
PASS shared/pollTiming (5 cases)
PASS gen3/visualData (8 cases)
PASS am4/visualData (6 cases)
PASS shared/zip (22 cases)
PASS shared/xml (26 cases)
PASS gen3/fasBundle (30 cases)
PASS gen3/fasSetlists (29 cases)
PASS gen3/systemDump (26 cases)
PASS gen3/fullResIr (23 cases)
PASS fm3/presetbody-records (7 prelude/chain record cases)
PASS fm3/preset-synth-trailing (2 trailing-boundary cases)
  cache/gen3-walk-model: profiles — message object 0x268/0x1c0, grid blob 640/496/640, cab stride 0x2b0/0x220, sweep bound 0x3d/0x3b, cab sub 0x68/0x9f/0xa4
  cache/gen3-walk-model: request builders — captured cab frames for FM3/FM9/III and the captured 0x4b preset-name frame reproduce byte-exactly
  cache/gen3-walk-model: block descriptor — 56-byte count at payload+0x04, 80-byte at +0x1C; other lengths, counts above 0x800 and foreign subs reject
  cache/gen3-walk-model: a reported count cuts the walk to 0..count-1 (no stop run, no lookahead) — control walks 0..51
  cache/gen3-walk-model: a count cannot widen maxParamId or a known size; NaN/Infinity/fractional/negative counts are ignored
  cache/gen3-walk-model: count 0 sends no query; a count keeps a device that freezes above id 20 untouched (the same device freezes without it)
  cache/gen3-walk-model: labels — class {1,10,11,12} + non-zero label word walks even with a non-zero default; class 2 and a missing label word stay float
  cache/gen3-walk-model: labels are requested in ascending raw-value order (0..3, and 10..12 for a shifted list) and kept in arrival order
  cache/gen3-walk-model: readBlockParamCounts reads both descriptor forms, ignores a descriptor echoing another block, and its map drives the walk to 0..count-1
  cache/gen3-walk-model: preset names — the leading NUL-terminated run is the name (captured "<EMPTY>" reply), padding kept, replies paired by request order
  cache/gen3-walk-model: cab/IR reads return the raw payload and the model stride (0x220 FM3 / 0x2b0 III); nothing is interpreted
  cache/gen3-walk-model: block sweep bound — ordinals 1..60 on the III, 1..58 on FM3/FM9, none for any other model
  cache/gen3-walk-model: counts 544/688 decode from their septet pair (the raw-u16 frame is rejected); a label reply with c=1/3 stays a real label
PASS cache/gen3-walk-model (13 cases)
  cache/special-tables: record shapes — 0xFFFF plain enum (all-zero body), 0xFFF0.. enum with the parallel wire-id array, names verbatim
  cache/special-tables: merge — specials land last in their section in ascending id (0xFFF0 before 0xFFF1), a missing section is appended; invalid tables are refused
  cache/special-tables: privacy — mergeSpecialTables keeps 0xFFF0..0xFFF2 and drops 0xFFFF / 0xFFF3+ (assertNoUserTables accepts it); the local merge keeps all and is rejected by the guard
  cache/special-tables: a merge adds the FACTORY 1 names to cabIrs and the carrying section's recordCount (1 -> 2); the profile-safe merge leaves the preset table out
  cache/special-tables: byte-walker parity — the merged records re-encode to a cache the byte walker reads back identically (names and wire ids included)
  cache/special-tables: an unused cab bank (all names empty, one wire id per name) survives the byte walk as an enum table
  cache/special-tables: 0xFFFF in section 1, 0xFFF0..0xFFFE in section 11; the id range is integer-only and excludes 0xFFFF
  cache/special-tables: an undecoded table cannot be invented — an empty/unknown bank is refused or reported raw, and only decoded names become a record
PASS cache/special-tables (8 cases)
  am4/definition-walk: the three modules expose only read/poll/parse functions and constants — the exact surface is pinned, nothing write-like can be added silently
  am4/definition-walk: the frame builder accepts only action 0x0D / 0x12 and only models 0x14 / 0x15 — SET, SET_NORM, nudge, rename, save and transfer actions are refused
  am4/definition-walk: the slot-0x15 cab-name request reproduces the documented 23-byte frame exactly
  am4/definition-walk: descriptor 0x07DD (no payload), definition 0x07DC (u32 index), label 0x07EB ({index, ordinal}) build for AM4 and VP4
  am4/definition-walk: block descriptor — exactly 54 bytes, parameter count = u16 at payload+0x02, zero means an empty block
  am4/definition-walk: definition — tc = (hi << 4) | lo, min/max/def/step copied raw, class {1,2,10,11,12} + flags bit 0x04 opens a label list, min > max rejected
  am4/definition-walk: labels come from the 32-byte field at payload+0x08 (the 8-byte echo/value header is excluded), NUL-terminated, non-printables as spaces
  am4/definition-walk: end-to-end walk — 2 descriptors, 3 definitions, 3 labels; the +0x20 word alone opens the gate; a fractional max rounds the label count up; every frame is action 0x0D
  am4/definition-walk: a lost definition is counted and skipped; a malformed label ends its list — the collected labels stay visible, nothing is fabricated
  am4/definition-walk: cab names — 32-byte field + attribute (0/1/2, else 255); a 32-byte reply leaves the attribute unknown instead of inventing 255
  am4/definition-walk: readAm4CabNames reads the User bank one slot at a time (action 0x12) and builds 0xFFF0 only when every attribute is known
  am4/definition-walk: readAm4PresetNames — one action 0x12 read per location, the hardware-verified 55-byte name frame, "<EMPTY>" kept
PASS am4/definition-walk (12 read-only cases)
PASS gen3/common container (23 cases: encodeSubOp14, func-1 round-trip, septet stream)
PASS gen3/common telemetry reads (18 HW-validated cases: 0x20/0x21/0x4C/0x4D/0x9B/0x79)
PASS gen3/common status record (6 cases: single 0x2E poll, 496/640 length-driven grid, CPU @ +0x0C)
PASS gen3/common topology read (7 cases: C6 — registry topology gate, FM3 golden 12x4, FM9 contested, III unknown, VP4/AM4 refuse)
PASS gen3/fm9 instance write (5 cases: C9 — table identity, model instance count, unknown-count write gate, no FM3 maxima)
PASS gen3/common func-1 consolidation (29 pre-refactor byte goldens + container equivalence)
PASS gen3/common local reads (11 cases: 0x29/0x2A/0x2C/0x2D/0x31/0x7C builders + parsers)
PASS gen3/common block reads + 0x64 ack (12 cases: 0x01/0x39/local accessors + result codes)
PASS gen3/common sub-op namespace gating (4 cases: 0x9F ungated after U2, gate lookup, cab-bank walk)
PASS gen3/common preset header (5 cases: 0x9F builder, field layout, handler errors, 0x130 geometry)
PASS gen3/common transfer session (5 cases: 0x69-0x6D read-only peeks, status-5 convention)
  [gen3/transfer] preset bank A: 128 groups, 1280 planned frames, 3159040 B -> 3159040 B byte-identical (dry-run)
  [gen3/transfer] system+gb+fc: 66 planned frames, 197270 B byte-identical (dry-run)
  [gen3/transfer] user cab: 4-record extract + 512-record bank, all plans byte-identical (dry-run, gated)
PASS gen3/common transfer engine (18 cases: begin/chunk/commit, 0x64 acks, abort/timeout, gating, real-fixture round-trip)
PASS gen3/common transfer profile (12 cases: C5 profile parameters, FM3 byte identity, AM4/VP4 triad plans, no triad literal)
PASS gen3/common codec brands + P490 (19 cases: four branded roles, P490 AM4-fixture round-trip, cross-profile rejection, independent C4 selectors, VP4-F7 open, wire hashes)
PASS gen3/common func capabilities (5 cases: 0x5A-0x5C/0x67-0x69 unsupported on FM3, III/FM9 unclaimed)
PASS gen3/common model required (5 cases: no default model byte, unknown throws, grep gate)
PASS axe-fx-iii/status dump (5 cases: 0x13 model-byte parse)
PASS gen3/writer rename (3 cases: sub 0x28 opcode)
  [gen3/userCabDump] full FM3 bank: 512 records, 462 populated / 50 empty, 4096 chunks re-encoded, 5296640 B parsed -> 5296640 B rebuilt, byte-identical
  [gen3/userCabDump] dyna_cabs_fm3_1p09.syx is 0x5D/0x5E/0x5F (vendor DynaCab) — refused, not parsed
PASS gen3/userCabDump (20 cases: 0x19 trigger + 0x7A/0x7B/0x7C parse/build, fixture lossless round-trip)
PASS gen3/common typed writes (14 cases: 0x00/0x0A-0x0F/0x12/0x52/0x70/0x81 builders + func-1/0x64 ack parsers)
PASS gen3/common func writes (8 cases: 0x04 re-emit + 0x14 tempo SET, FM3 refusal, LSB-first BPM)
PASS gen3/common system reads (7 cases: 0x47 identity request/reply, payload split unknown, 0x0F gate)
PASS gen3/common typed reads (6 cases: sub 0x00 read half, len-0 echo, D-04 string rejected)
PASS catalog/support-status (42 cases: derived label == render(support), no device-wide wording, evidence paths, AM4 scoped / VP4 uncalibrated / II+gen1 pinned)
PASS catalog/editor-supplementary (9 cases: tier-C has no wire id, no PARAMS leak, enum vocab untouched, FM9 tier-B provenance, JSON mirrors source)
PASS gen3/param-address (11 cases: 22 FM3 + 30 III duplicate-address aliases, canonical/reverse guard, undeclared-collision refusal, integrity sweep)
PASS gen3/vp4/display-contracts (7 cases: 1,267 params calibrated-or-unqualified, labels/widgets recovered, 6 meter controls / 9 dB ranges, JSON mirrors source)

All 174 test(s) passed.
PASS  browser-safe: src/index.ts
PASS  browser-safe: src/cache/index.ts
PASS  browser-safe: src/shared/index.ts
PASS  browser-safe: src/support/index.ts
PASS  browser-safe: src/convert/index.ts
PASS  browser-safe: src/core/index.ts
PASS  browser-safe: src/core/protocol/registry/index.ts
PASS  browser-safe: src/am4/index.ts
PASS  browser-safe: src/gen1/index.ts
PASS  browser-safe: src/gen2/axe-fx-ii/index.ts
PASS  browser-safe: src/gen3/fm3/index.ts
PASS  browser-safe: src/gen3/fm9/index.ts
PASS  browser-safe: src/gen3/axe-fx-iii/index.ts
PASS  browser-safe: src/gen3/common/index.ts
PASS  browser-safe: src/gen3/vp4/index.ts
PASS  browser-safe: src/devices/gen1/index.ts
PASS  browser-safe: src/devices/gen3/index.ts
PASS  browser-safe: src/devices/am4/index.ts
check-browser-safe: all 18 entry points bundle clean for the browser.
catalog:check OK — 8 files match the TypeScript source.
cache:check — FM3 fw 12.0 (model 0x11) via buildCache:
  records consumed : 2494 (source: live)
  enum lists       : 466/471 exact (mismatch 0, missing 5, non-special missing 0) [need >= 466, mismatch 0]
  ranges           : 1831/1831 agree (100.00%) [need >= 99.5%]
  DELAY roster     : 27 models, [0]='Digital Mono' [need 27]
  cab-IR banks     : FACTORY 1=1024, FACTORY 2=1024, LEGACY=189 (all exact)
  families mapped  : 39 (all seeds anchored)
cache:check PASS — built FM3 cache matches shipped catalog within thresholds.
```

## Residual risk / notes for the Linux run

- The suite pins `test/cache/...` goldens that read committed fixtures; all of
  them are ASCII/LF text or `.syx` binary, and none is hashed by raw bytes
  except the two fixed here.
- `cache/livewalk-traffic` hashes **parsed** trace strings (`join('\n')`), not
  file bytes, so it is EOL-independent.
- The `SKIP` lines in the gate are pre-existing environment skips (no FM3 editor
  cache / no walk captures in this checkout), not failures.
