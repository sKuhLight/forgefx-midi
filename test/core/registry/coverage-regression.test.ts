/**
 * C16 — the coverage ledger regression test.
 *
 * A checked-in copy of the campaign ledger (`test/fixtures/multidevice/coverage-matrix.json`,
 * schema `multidevice-core/coverage-matrix/1`) is verified against the branch
 * implementation. The artefact is a LEDGER, not a scoreboard:
 *
 *   1. STRUCTURE — five devices, `universe.total === operations.length`, unique
 *      ids, known availability/implementation vocabularies.
 *   2. RECOMPUTATION — every headline metric the artefact defines is recomputed
 *      from the operation rows and compared with the checked-in value (a
 *      hand-edited headline fails). `physicalAndSemanticKnown` has no stated
 *      definition in `countingRules`, so it is floor-checked only and labelled
 *      as such (an honest gap, not a silent skip).
 *   3. FACETS — the per-device facet tally and `byAvailability` are recomputed.
 *   4. NO REGRESSION — a metric below its checked-in FLOOR fails; a metric above
 *      it requires an entry in `COVERAGE_GROWTH_EVIDENCE` (device + metric +
 *      citation), so growth is documented.
 *   5. TRUTHFULNESS — every `confirmed-unsupported` row resolves to a registry
 *      `confirmed-unsupported` entry that carries an `unsupportedBasis`; no
 *      operation is both `implemented-*` and explicitly `unknown` /
 *      `discovery-blocked`.
 *   6. IMPLEMENTATION ANCHORS — every `implemented-*` row maps to a shipped
 *      builder/parser surface: a declarative op contract (the gen-3 common
 *      tables), otherwise an anchored module; every `implemented-and-qualified`
 *      row must additionally name an exported builder/parser symbol.
 *   7. REGISTRY AGREEMENT — for every operation both artefacts assess, the
 *      availability states agree. The named reconciliation covers
 *      "presence known, semantics unresolved" (VP4 0x1B), and
 *      `REGISTRY_ONLY` records every registry entry outside the SPEC-v2
 *      per-device universe with a reason.
 *   8. GAP RECONCILIATION — the three availability gaps package 18 flagged
 *      (FM3 0x4C, FM3 0x5D/5E/5F, FM9 0x67-69) are pinned to their corrected
 *      state with the evidence line that justifies it. They are NOT waived.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEVICE_PROFILES,
  normalizeOperationId,
} from '../../../src/core/protocol/registry/index.js';
import { GEN3_BLOCK_READ_CONTRACTS } from '../../../src/gen3/common/blockReads.js';
import { GEN3_FUNC_WRITE_CONTRACTS } from '../../../src/gen3/common/funcWrites.js';
import { GEN3_LOCAL_READ_CONTRACTS } from '../../../src/gen3/common/localReads.js';
import { GEN3_COMMAND_REGISTRY } from '../../../src/gen3/common/operationRegistry.js';
import { GEN3_SYSTEM_READ_CONTRACTS } from '../../../src/gen3/common/systemReads.js';
import { GEN3_TELEMETRY_OPS } from '../../../src/gen3/common/telemetry.js';
import { GEN3_TYPED_READ_CONTRACTS } from '../../../src/gen3/common/typedReads.js';
import { GEN3_TYPED_WRITE_CONTRACTS } from '../../../src/gen3/common/writeOps.js';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = join(here, '..', '..', '..');
const FIXTURE = join(here, '..', '..', 'fixtures', 'multidevice', 'coverage-matrix.json');

/**
 * sha256 of the checked-in ledger (see the fixture README). Re-pinned by
 * package 22 to the FM3-reconciled artifact — `impl` strings re-derived from
 * `src/` at d66c839, every facet untouched — and again by package 23 to the
 * FM9/III/AM4/VP4-reconciled artifact: three AM4 rows and one VP4 row
 * re-graded from the reviewed specs, plus the ONE facet this campaign moves
 * (`am4:func:0x1F` physical-qualification 6, on the HW-AM4-FN1F receipt).
 *
 * Package 27 re-pins it for the VP4 read-side adapter wiring: the four
 * preset-dump READ rows (`func:0x03` + `0x77`/`0x78`/`0x79`) move
 * `recognized-not-enabled` → `implemented-but-incomplete`, because the shared
 * reader exposes that read on VP4 and P27 pins its model-0x14 request +
 * reply-chain collection (`test/gen3/vp4/adapter-reads.test.ts`). No facet
 * changes; the universe stays 50 rows.
 *
 * Package 28 re-pins it for the LINE-ENDING contract only: the ledger VALUES did
 * not change. The previous constant was the sha256 of a CRLF working-tree copy,
 * which is why it matched on Windows and failed on Linux. The repository is now
 * canonical LF (root `.gitattributes`: `* text=auto eol=lf` + `*.json text
 * eol=lf`), so this hash is over LF bytes on every platform. A checkout whose
 * working copy still carries CR fails loudly below instead of reporting a
 * mysterious hash mismatch — run `git checkout -- <file>` after the
 * `.gitattributes` change.
 */
const EXPECTED_LEDGER_SHA256 = 'b991f10581a87e638019e968556c1d19e1f3dbcd3d532e42b66f95153e3b660e';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`[coverage-regression] ${msg}`);
}

interface CoverageOperation {
  readonly id: string;
  readonly direction: string;
  readonly availability: 'supported' | 'confirmed-unsupported' | 'unknown';
  readonly impl: string;
  readonly facets: Readonly<Record<string, number>>;
}

interface CoverageDevice {
  readonly displayName: string;
  readonly modelByte: string;
  readonly containerProfile: string;
  readonly universe: {
    readonly total: number;
    readonly byAvailability: Readonly<Record<string, number>>;
    readonly topLevel: number;
    readonly func1SubOps: number;
    readonly parameterPlane: number;
  };
  readonly headline: Readonly<Record<string, number>>;
  readonly facetCounts: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly operations: readonly CoverageOperation[];
}

interface CoverageLedger {
  readonly schema: string;
  readonly generatedAt: string;
  readonly devices: Record<string, CoverageDevice>;
}

const LEDGER = JSON.parse(readFileSync(FIXTURE, 'utf8')) as CoverageLedger;

const DEVICES = ['fm3', 'fm9', 'axe-fx-iii', 'am4', 'vp4'] as const;
type Device = (typeof DEVICES)[number];

const IMPLEMENTED = new Set(['implemented-and-qualified', 'implemented-but-incomplete', 'implemented-but-incorrect']);
const RECOGNIZED = new Set(['recognized-but-not-enabled', 'recognized-not-enabled', 'blocked-pending-evidence']);
const IMPL_VOCABULARY = new Set([...IMPLEMENTED, ...RECOGNIZED, 'missing', 'not-in-audit', 'absent-from-impl-audit']);
const AVAILABILITY_VOCABULARY = new Set(['supported', 'confirmed-unsupported', 'unknown']);

/**
 * `universe.topLevel` / `func1SubOps` / `parameterPlane` are recomputed from the
 * operation ids. One pinned discrepancy: the FM3 `topLevel` field says 48 while
 * the rows contain 49 top-level ids, because `func:unmapped/*` is counted in
 * `total` but not in `topLevel` (the surrounding note says "49 top-level incl.
 * the unmapped group"). Recorded here rather than silently skipped — the parts
 * are reconciled against the ROWS, which is the authoritative count.
 */
const UNIVERSE_PART_RECONCILIATIONS: ReadonlyArray<{
  device: Device;
  field: 'topLevel' | 'func1SubOps' | 'parameterPlane';
  declared: number;
  actual: number;
  reason: string;
}> = Object.freeze([
  Object.freeze({
    device: 'fm3',
    field: 'topLevel',
    declared: 48,
    actual: 49,
    reason: 'func:unmapped/* is in total but not in topLevel; the artifact note itself says 49 top-level including the unmapped group',
  }),
]);

/**
 * The checked-in floor: the ledger state accepted by package 19, re-based by
 * package 22 (FM3 coverage reconciliation, `FM3-COVERAGE-RECON.md`).
 *
 * The FM3 re-base is deliberately TWO-DIRECTIONAL, which is why the IAQ floor
 * moves DOWN (21 -> 18) while `implemented` moves up (38 -> 100):
 *
 *  - UP: packages 1–19 shipped codecs (telemetry, local/block reads, session
 *    peeks, typed writes, transfer plans, user-cab/system dumps, `0x47`,
 *    `sub 0x00`) whose rows the ledger still called `missing` / `recognized` /
 *    `absent-from-impl-audit`. The implementations already existed at
 *    `d66c839`; only the accounting was stale. 62 rows move into `implemented`.
 *  - DOWN: 12 rows were over-claimed as `implemented-and-qualified` — 4 with no
 *    receipt at all (`func:0x43`, `sub:0x28` physical 0; `func:0x13`,
 *    `sub:0x09` physical 3), 1 documented-wrong (`sub:0x16`, whose anchor named
 *    the `func:0x0B` builder), and 7 write-only rows with no write receipt
 *    (`func:0x10`, `func:0x11`, `sub:0x24`, `sub:0x26`, `sub:0x27`,
 *    `sub:0x32`, `sub:0x52` — the matrix itself says "writes are 0
 *    device-qualified"). The same audit credits 9 read codecs that already
 *    carry a physical-6 receipt (`sub:0x1F`, `0x20`, `0x21`, `0x2C`, `0x2E`,
 *    `0x31`, `0x4C`, `0x4D`, `0x9B`), so the net IAQ delta is 21 -> 18.
 *
 * The decrease is an honest over-claim CORRECTION, not a capability loss: no
 * row leaves `implemented`, no facet number changes, and every removed IAQ row
 * is either receipt-less, write-only, or documented-wrong.
 *
 * Package 23 re-bases the four remaining devices from the reviewed
 * reconciliation specs (`FM9-III-INTEGRATION-SPEC.md` §4,
 * `AM4-VP4-INTEGRATION-SPEC.md` §5) at f789382:
 *
 *  - AM4: `implemented` 7 -> 10. `func:0x01` IS the parameter plane the
 *    `param:*` row already credits (ledger defect L1: one wire slot counted
 *    twice with opposite results), `func:0x03` has shipped active/stored
 *    dump-request builders (L2), and `func:0x1F` has the HW-validated atomic
 *    read (L2). `qualified` and `implementedAndQualified` 0 -> 1 for that one
 *    fn-0x1F row: it carries a real receipt (53/53 chunks across 17 audio
 *    blocks) and names an exported symbol, so it is the ONLY AM4 row allowed
 *    to claim physical qualification. `func:0x12`/`func:0x1B` stay `missing` —
 *    their implemented 0x12/0x1B objects are ACTIONS inside fn 0x01, a
 *    different namespace.
 *  - VP4: `implemented` 1 -> 2 and `libraryRecognizedNotEnabled` 42 -> 41.
 *    `func:0x01` is the length-header parameter plane `param:*` targets; the
 *    row was labelled `recognized-not-enabled` while the codec was already
 *    installed and reachable. This is a RE-LABEL, not a deletion: the total
 *    row count is unchanged (50), so the bucket floor moves down with it.
 *  - FM9 (16/14/12/1/26) and Axe-Fx III (23/17/5/2/26) are UNCHANGED: every
 *    op the reviewed §4 tables credit already carries that grade, and all 37
 *    FM9 + 23 III `unknown` rows stay `unknown` — the editor adds no wire
 *    coverage, so there is nothing new to credit.
 *
 * Package 27 re-bases ONE device: VP4 `implemented` 2 -> 6 and
 * `libraryRecognizedNotEnabled` 41 -> 37. The four preset-dump READ rows
 * (`func:0x03` request, `func:0x77`/`0x78`/`0x79` reply framing) were graded
 * `recognized-not-enabled` while `VP4_DESCRIPTOR.reader.dumpStoredPresetBinary`
 * already shipped them through the model-agnostic gen-3 reader; AM4-VP4 §5.2
 * calls the true status "exposed but unvalidated". P27 pins the module-0x14
 * request frame and the 0x77/0x78/0x79 collection in
 * `test/gen3/vp4/adapter-reads.test.ts`, so the honest grade is
 * `implemented-but-incomplete` (shipped, no VP4 capture). Nothing else moves:
 * no facet, no qualification, no `unknown` row promoted, universe stays 50.
 * The four rows are the ONLY preset-dump/reply framing credited; the stored
 * dump BODY for 0x14 stays gated (`getProfile(0x14)` refuses).
 */
const COVERAGE_FLOOR: Readonly<Record<Device, Readonly<Record<string, number>>>> = Object.freeze({
  fm3: Object.freeze({ discovered: 120, implemented: 100, qualified: 37, implementedAndQualified: 18, libraryRecognizedNotEnabled: 16, physicalAndSemanticKnown: 30 }),
  fm9: Object.freeze({ discovered: 16, implemented: 14, qualified: 12, implementedAndQualified: 1, libraryRecognizedNotEnabled: 26, physicalAndSemanticKnown: 7 }),
  'axe-fx-iii': Object.freeze({ discovered: 23, implemented: 17, qualified: 5, implementedAndQualified: 2, libraryRecognizedNotEnabled: 26, physicalAndSemanticKnown: 2 }),
  am4: Object.freeze({ discovered: 49, implemented: 10, qualified: 1, implementedAndQualified: 1, libraryRecognizedNotEnabled: 0, physicalAndSemanticKnown: 0 }),
  vp4: Object.freeze({ discovered: 50, implemented: 6, qualified: 0, implementedAndQualified: 0, libraryRecognizedNotEnabled: 37, physicalAndSemanticKnown: 0 }),
});

/**
 * Growth above the floor is allowed only with an evidence line. A raised ledger
 * must add `{ device, metric, evidence }` here (and the commit/report must state
 * the capture or artifact that justifies it).
 *
 * Package 22 re-derives the FM3 implementation column from the code at
 * `d66c839`; the floor is re-based to the same values, so these entries
 * document the delta rather than unlock it.
 *
 * Package 23 documents the AM4/VP4 deltas from `AM4-VP4-INTEGRATION-SPEC.md`
 * §5 at `f789382`. FM9/III grew nothing (their reviewed §4 tables already
 * match the ledger), so they have no entry.
 */
const COVERAGE_GROWTH_EVIDENCE: ReadonlyArray<{ device: Device; metric: string; evidence: string }> = Object.freeze([
  Object.freeze({
    device: 'fm3',
    metric: 'implemented',
    evidence:
      'FM3-COVERAGE-RECON.md §1/§3 (2026-11-29) @ d66c839: the 120-row TRUE column re-derives implemented 38 -> 100 from exported codec symbols already present in src/ (packages 1–19); the ledger under-counted, no new code or evidence was added',
  }),
  Object.freeze({
    device: 'fm3',
    metric: 'libraryRecognizedNotEnabled',
    evidence:
      'FM3-COVERAGE-RECON.md §1: recognized 10 -> 16 — 6 deliberate gates/simulator shapers move out of `missing`/`absent-from-impl-audit` and `sub:0x56` folds `blocked-pending-evidence` into the recognized bucket; no host codec is claimed',
  }),
  Object.freeze({
    device: 'am4',
    metric: 'implemented',
    evidence:
      'AM4-VP4-INTEGRATION-SPEC.md §5.1 (2026-11-29) @ f789382: implemented 7 -> 10 — `func:0x01` IS the parameter plane (`src/am4/setParam.ts` builders + `readFrame.ts` read envelope; ledger defect L1, the same wire slot as `param:*`), `func:0x03` has the shipped active/stored dump-request builders (`buildRequestActiveBufferDump`/`buildRequestStoredPresetDump`, `test/am4/setparam.test.ts`), `func:0x1F` has the atomic-read codec (`shared/readOps.ts`). Accounting only — no wire code changed.',
  }),
  Object.freeze({
    device: 'am4',
    metric: 'qualified',
    evidence:
      'AM4-VP4-INTEGRATION-SPEC.md §5.1 + §6.1 F8 @ f789382: `func:0x1F` is the only row whose physical-qualification facet this campaign sets (0 -> 6), on the real HW-AM4-FN1F receipt — 53/53 chunks across 17 audio blocks, cited at `src/devices/am4/descriptor.ts:179-194` and `src/devices/am4/shared/readOps.ts:163-202`, with probe goldens in `test/am4/setparam.test.ts:229-240`. No other AM4 row gains a physical grade; the 36 undecoded live slots keep theirs at 0/absent.',
  }),
  Object.freeze({
    device: 'am4',
    metric: 'implementedAndQualified',
    evidence:
      'Same single receipt as `qualified`: `func:0x1F` is the one AM4 `implemented-and-qualified` row and it names an exported symbol (`readAllParams`), so case 6 can machine-check the claim instead of trusting prose.',
  }),
  Object.freeze({
    device: 'vp4',
    metric: 'implemented',
    evidence:
      'AM4-VP4-INTEGRATION-SPEC.md §5.2 @ f789382: implemented 1 -> 2 — `func:0x01` is the VP4 length-header parameter plane that `param:*` already credits and that `structureBlob`/`setParam` target (`src/gen3/vp4/setParam.ts`; codec override installed for model byte 0x14, `set_param` in the write allowlist). The row was mislabelled `recognized-not-enabled`. `libraryRecognizedNotEnabled` falls 42 -> 41 by the same move — one row changed bucket, nothing was deleted (universe stays 50).',
  }),
  Object.freeze({
    device: 'vp4',
    metric: 'implemented',
    evidence:
      'AM4-VP4-INTEGRATION-SPEC.md §5.2 (2026-11-29) + PACKAGE27-REPORT.md @ 3f1f377+P27: implemented 2 -> 6 — the four preset-dump READ rows (`func:0x03` request + `0x77`/`0x78`/`0x79` reply framing) were graded `recognized-not-enabled` although `VP4_DESCRIPTOR.reader.dumpStoredPresetBinary` already sends the model-0x14 fn=0x03 frame and collects the 0x77/0x78/0x79 chain through the shared reader; §5.2 itself grades them "exposed but unvalidated". P27 pins that framing on VP4 (`test/gen3/vp4/adapter-reads.test.ts`), and `libraryRecognizedNotEnabled` falls 41 -> 37 by the same four rows. No facet, no qualification, no `unknown` row, no universe change; the dump BODY for 0x14 stays gated.',
  }),
]);

/**
 * "Presence known, semantics unresolved" — the ONLY state disagreement allowed
 * between the ledger and the registry. Both sides are right about different
 * questions: the ledger records that the slot exists; the registry refuses to
 * score an operation whose identity is unresolved (C-01 / an undocumented
 * handler). The test requires the registry's `unknowns` list to explain it.
 *
 * Package 22 removed the FM3 `sub:0x9F` entry: U2 round 2 resolved C-01 (one
 * handler on fw 13.00-beta-3), so the registry and the ledger now agree and the
 * slot is no longer "presence known, semantics unresolved".
 */
const PRESENCE_VS_SEMANTICS: ReadonlyArray<{
  device: Device;
  id: string;
  coverage: 'supported';
  registry: 'unknown';
  reason: string;
}> = Object.freeze([
  Object.freeze({
    device: 'vp4',
    id: 'func:0x1B',
    coverage: 'supported',
    registry: 'unknown',
    reason: 'top-level 0x1B is VP4-only and its handler (0x8000f2dc) is unreverse-engineered — semantic Blocked',
  }),
]);

/**
 * Registry availability entries the SPEC-v2 per-device universe does not
 * enumerate. Each one is a deliberate, evidenced device fact; the reason names
 * why the ledger has no row. Keeping the list explicit means a new
 * registry-only entry cannot appear silently.
 */
const REGISTRY_ONLY: ReadonlyArray<{ device: Device; id: string; reason: string }> = Object.freeze([
  { device: 'fm3', id: 'func:0x09', reason: 'the fw13 top-level 0x09 path is absent (error 5); the ledger tracks the real path (sub 0x28), not the dead slot' },
  { device: 'fm3', id: 'func:0x15', reason: 'recorded from the discovery pack physical scope; the SPEC-v2 top-level list does not name 0x15' },
  { device: 'fm3', id: 'func:0x5A', reason: 'build-scoped confirmed-absent slot; not part of the SPEC-v2 universe' },
  { device: 'fm3', id: 'func:0x5B', reason: 'build-scoped confirmed-absent slot; not part of the SPEC-v2 universe' },
  { device: 'fm3', id: 'func:0x5C', reason: 'build-scoped confirmed-absent slot; not part of the SPEC-v2 universe' },
  { device: 'fm3', id: 'func:0x67', reason: 'build-scoped confirmed-absent slot (error 5); not part of the SPEC-v2 universe' },
  { device: 'fm3', id: 'func:0x68', reason: 'build-scoped confirmed-absent slot (error 5); not part of the SPEC-v2 universe' },
  { device: 'fm3', id: 'func:0x69', reason: 'build-scoped confirmed-absent slot (error 5); not part of the SPEC-v2 universe' },
  { device: 'fm9', id: 'func:0x09', reason: 'no FM9 error frame exists, so absence cannot be proven; the SPEC-v2 FM9 universe does not name top-level 0x09' },
  { device: 'fm9', id: 'func:0x01/sub:0x31', reason: 'assessed from DP §3.7; the FM9 SPEC-v2 universe tracks 0x2F/0x31 as unassessed rows only where the 53-op list names them' },
  { device: 'fm9', id: 'func:0x67', reason: 'ARCHITECTURE §7.2 says the FM9 FullRes family is live; the 53-op FM9 universe does not enumerate the group' },
  { device: 'fm9', id: 'func:0x68', reason: 'same FullRes family as 0x67; the 53-op FM9 universe does not enumerate the group' },
  { device: 'fm9', id: 'func:0x69', reason: 'same FullRes family as 0x67; the 53-op FM9 universe does not enumerate the group' },
  { device: 'axe-fx-iii', id: 'func:0x09', reason: 'no III error frame exists, so absence cannot be proven; the III universe does not name top-level 0x09' },
  { device: 'axe-fx-iii', id: 'func:0x1F', reason: 'documented top-level slot; the III universe tracks the fn-1 bulk read (sub 0x1F) instead' },
  { device: 'axe-fx-iii', id: 'func:0x4C', reason: 'editor candidate only; the III universe does not name it' },
  { device: 'am4', id: 'func:0x02', reason: 'the AM4 action namespace is editor-derived metadata, not a top-level op; the universe tracks param:*' },
  { device: 'am4', id: 'func:0xCE', reason: 'the pseudo-block selector; the universe tracks param:* instead' },
]);

/** Declarative op contracts shipped in the gen-3 common modules. */
const DECLARATIVE_SURFACE: ReadonlySet<string> = new Set(
  [
    ...GEN3_COMMAND_REGISTRY,
    ...GEN3_LOCAL_READ_CONTRACTS,
    ...GEN3_BLOCK_READ_CONTRACTS,
    ...GEN3_TYPED_READ_CONTRACTS,
    ...GEN3_FUNC_WRITE_CONTRACTS,
    ...GEN3_TYPED_WRITE_CONTRACTS,
    ...GEN3_SYSTEM_READ_CONTRACTS,
    ...GEN3_TELEMETRY_OPS,
  ]
    .map((entry) => (entry as { id?: string }).id)
    .filter((id): id is string => typeof id === 'string')
    .map((id) => normalizeOperationId(id)),
);

/**
 * Every `implemented-and-qualified` claim names a concrete exported symbol.
 *
 * Package 22 added the nine IAQ rows the audit re-credited from `missing`
 * (FM3-COVERAGE-RECON.md §6.3.4). Entries for rows that were DOWNGRADED out of
 * IAQ are retained where the symbol is still the real one — an accurate anchor
 * keeps case 6 stricter than the module fallback would be. The one exception is
 * `sub:0x16`: its old anchor named the `func:0x0B` builder, so it is REPOINTED
 * to the actual `0x16` symbol (spec §6.3.6) rather than left as a factual error.
 *
 * Package 23 adds `am4:func:0x1F`, the single row it promoted to
 * `implemented-and-qualified`: the symbol has to be the surface the receipt
 * validated (`readAllParams`), not the request builder alone.
 */
const SYMBOL_ANCHORS: Readonly<Record<string, { module: string; symbol: string }>> = Object.freeze({
  'fm3:func:0x03': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildRequestPresetDump' },
  'fm3:func:0x08': { module: 'src/shared/firmware.ts', symbol: 'buildFirmwareVersionQuery' },
  'fm3:func:0x0A': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetBypass' },
  'fm3:func:0x0B': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetChannel' },
  'fm3:func:0x0C': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetScene' },
  'fm3:func:0x10': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildTempoTap' },
  'fm3:func:0x11': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetTuner' },
  'fm3:func:0x13': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildStatusDump' },
  'fm3:func:0x1F': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'assembleGen3BlockBulkRead' },
  'fm3:func:0x43': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildRequestEditBufferDump' },
  'fm3:func:0x64': { module: 'src/gen3/common/ack.ts', symbol: 'parseGen3Ack' },
  'fm3:func:0x01/sub:0x09': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetParameter' },
  'fm3:func:0x01/sub:0x16': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetChannelNativeUnverified' },
  'fm3:func:0x01/sub:0x19': { module: 'src/gen3/axe-fx-iii/telemetry.ts', symbol: 'buildBlockMonitorPoll' },
  'fm3:func:0x01/sub:0x23': { module: 'src/gen3/axe-fx-iii/telemetry.ts', symbol: 'buildGraphCurvePoll' },
  'fm3:func:0x01/sub:0x24': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetScene' },
  'fm3:func:0x01/sub:0x26': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildStorePreset' },
  'fm3:func:0x01/sub:0x27': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSwitchPresetSysEx' },
  'fm3:func:0x01/sub:0x28': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildRenamePreset' },
  'fm3:func:0x01/sub:0x32': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetGridCell' },
  'fm3:func:0x01/sub:0x52': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetParameterContinuous' },
  'fm3:func:0x01/sub:0x1F': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildRequestEnumLabel' },
  'fm3:func:0x01/sub:0x20': { module: 'src/gen3/common/telemetry.ts', symbol: 'buildGridInputLevelPoll' },
  'fm3:func:0x01/sub:0x21': { module: 'src/gen3/common/telemetry.ts', symbol: 'buildGridOutputLevelPoll' },
  'fm3:func:0x01/sub:0x2C': { module: 'src/gen3/common/localReads.ts', symbol: 'buildCurrentSceneRead' },
  'fm3:func:0x01/sub:0x2E': { module: 'src/gen3/common/statusRecord.ts', symbol: 'buildStatusRecordPoll' },
  'fm3:func:0x01/sub:0x31': { module: 'src/gen3/common/localReads.ts', symbol: 'buildSelectorIndexRead' },
  'fm3:func:0x01/sub:0x4C': { module: 'src/gen3/common/telemetry.ts', symbol: 'buildConnectorMeterPoll' },
  'fm3:func:0x01/sub:0x4D': { module: 'src/gen3/common/telemetry.ts', symbol: 'buildControlInputPoll' },
  'fm3:func:0x01/sub:0x9B': { module: 'src/gen3/common/telemetry.ts', symbol: 'buildCpuMutePoll' },
  'fm9:func:0x0C': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetScene' },
  'axe-fx-iii:func:0x11': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetTuner' },
  'axe-fx-iii:func:0x01/sub:0x52': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetParameterContinuous' },
  // Package 23: the one AM4 row allowed to claim physical qualification. The
  // symbol is the whole atomic read (request build + 0x74/0x75/0x76 triple
  // reassembly), which is what the HW-AM4-FN1F receipt actually validated.
  'am4:func:0x1F': { module: 'src/devices/am4/shared/readOps.ts', symbol: 'readAllParams' },
});

/**
 * Family-level module anchor for every other implemented claim. The audit
 * itself classifies at func/sub family granularity; the module is where that
 * family's builder/parser lives. `param:*` is the device parameter plane.
 */
const MODULE_RULES: Readonly<Record<Device, ReadonlyArray<{ match: RegExp; module: string; reason: string }>>> = Object.freeze({
  fm3: Object.freeze([
    { match: /^func:0x03$|^func:0x7[789]$/, module: 'src/devices/gen3/presetDump.ts', reason: 'preset-dump stream parser/serializer' },
    { match: /^func:0x08$/, module: 'src/shared/firmware.ts', reason: 'firmware version query/parser' },
    { match: /^func:0x12$|sub:0x(10|19|23)$/, module: 'src/gen3/axe-fx-iii/telemetry.ts', reason: 'telemetry / monitor / graph / looper-control builders+parsers' },
    { match: /^func:0x64$/, module: 'src/gen3/common/ack.ts', reason: 'error/ACK parser' },
    // Package 22: the modules that actually carry the re-credited FM3 codecs.
    { match: /^func:0x00\/broadcast$/, module: 'src/shared/identify.ts', reason: 'identify broadcast builder + response parser' },
    { match: /^func:0x04$/, module: 'src/gen3/common/funcWrites.ts', reason: 'SysEx re-emit builder + no-ack negative' },
    { match: /^func:0x19$|^func:0x7[ABC]$/, module: 'src/devices/gen3/userCabDump.ts', reason: 'user-cab request/bank/group codec' },
    { match: /^func:0x47$/, module: 'src/gen3/common/systemReads.ts', reason: 'identity request/reply builder+parser' },
    { match: /^func:0x53$|^func:0x5[DEF]$|^func:0x6[ABC]$|^func:0x7[123]$/, module: 'src/gen3/common/transfer.ts', reason: 'transfer plans, chunk and footer payload builders' },
    { match: /sub:0x(01|02|03|04|06|07|13|17|18|39|83)$/, module: 'src/gen3/common/blockReads.ts', reason: 'fn-1 block descriptor/type/name/flag read codecs' },
    { match: /sub:0x00$/, module: 'src/gen3/common/typedReads.ts', reason: 'typed-value read request + reply parser (write half in writeOps)' },
    { match: /sub:0x(0A|0B|0C|0D|0E|0F|12|70|81)$/, module: 'src/gen3/common/writeOps.ts', reason: 'typed write groups, scratch write, control-event action' },
    { match: /sub:0x1[AB]$/, module: 'src/gen3/axe-fx-iii/readPolls.ts', reason: 'param-info / raw-param-value read builders' },
    { match: /sub:0x(29|2A|2C|2D|31|7C)$/, module: 'src/gen3/common/localReads.ts', reason: 'local preset/scene/selector reads' },
    { match: /sub:0x2E$/, module: 'src/gen3/common/statusRecord.ts', reason: 'status/grid record decode' },
    { match: /sub:0x(20|21|4C|4D|79|9B)$/, module: 'src/gen3/common/telemetry.ts', reason: 'telemetry polls + parsers (grid levels, meters, ADC, CPU mute, instance flag)' },
    { match: /sub:0x(69|6A|6B|6C|6D)$/, module: 'src/gen3/common/transferSession.ts', reason: 'transfer-session peek reads' },
    { match: /sub:0x9F$/, module: 'src/gen3/common/presetHeader.ts', reason: '0x130 preset-header read codec' },
    { match: /./, module: 'src/gen3/axe-fx-iii/setParam.ts', reason: 'gen-3 fn-1 / parameter-plane builders+parsers' },
  ]),
  fm9: Object.freeze([
    { match: /^func:0x03$|^func:0x7[789]$/, module: 'src/devices/gen3/presetDump.ts', reason: 'preset-dump stream parser/serializer' },
    { match: /sub:0x2E$/, module: 'src/gen3/common/statusRecord.ts', reason: 'status/grid record decode' },
    { match: /sub:0x(19|23)$/, module: 'src/gen3/axe-fx-iii/telemetry.ts', reason: 'telemetry / monitor / graph builders+parsers' },
    { match: /./, module: 'src/gen3/axe-fx-iii/setParam.ts', reason: 'shared gen-3 fn-1 / parameter-plane builders+parsers' },
  ]),
  'axe-fx-iii': Object.freeze([
    { match: /^func:0x03$/, module: 'src/devices/gen3/presetDump.ts', reason: 'preset-dump stream parser/serializer' },
    { match: /sub:0x2E$/, module: 'src/gen3/common/statusRecord.ts', reason: 'status/grid record decode' },
    { match: /^func:0x(5D|5E|5F|6D|6E|6F)$/, module: 'src/gen3/common/transfer.ts', reason: 'single parameterised transfer engine' },
    { match: /^func:0x(7D|7E|7F)$/, module: 'src/shared/firmwareTransfer.ts', reason: 'firmware transfer families' },
    { match: /./, module: 'src/gen3/axe-fx-iii/setParam.ts', reason: 'shared gen-3 fn-1 / parameter-plane builders+parsers' },
  ]),
  am4: Object.freeze([
    { match: /^func:0x7[789]$/, module: 'src/am4/presetDump.ts', reason: 'AM4 preset-dump frame codec (0x77/78/79), same standard as III 0x03' },
    { match: /^func:0x7[DdEeFf]$/, module: 'src/am4/firmware.ts', reason: 'AM4 firmware container codec (0x7D-7F) — the reference the shared III firmware-transfer is based on' },
    // Package 23: the three rows AM4-VP4 §5.1 re-derives (L1/L2).
    { match: /^func:0x1F$/, module: 'src/devices/am4/shared/readOps.ts', reason: 'fn-0x1F GET_ALL_PARAMS atomic per-block read (`readAllParams`, 0x74/0x75/0x76 triple)' },
    { match: /^(param:\*|func:0x01)$/, module: 'src/am4/setParam.ts', reason: 'AM4 fn-0x01 action-header parameter plane — SET/NUDGE/TOGGLE/save builders plus the read-envelope parser in `src/am4/readFrame.ts`' },
    { match: /^func:0x03$/, module: 'src/am4/setParam.ts', reason: 'fn-0x03 preset-dump request builder (`buildRequestActiveBufferDump` / `buildRequestStoredPresetDump`)' },
  ]),
  vp4: Object.freeze([
    { match: /^param:\*$/, module: 'src/gen3/vp4/setParam.ts', reason: 'VP4 length-header parameter plane' },
    // Package 23: `func:0x01` is that same plane, not a recognized-but-unbuilt slot.
    { match: /^func:0x01$/, module: 'src/gen3/vp4/setParam.ts', reason: 'VP4 fn-0x01 length-header parameter plane — frame codec, continuous writes, bypass and save' },
    // Package 27: the preset-dump READ path as the VP4 device exposes it. The
    // request builder is the shared gen-3 one and the framing parser lives in
    // devices/gen3/presetDump.ts; the adapter module is where VP4 reaches it.
    { match: /^func:0x03$|^func:0x7[789]$/, module: 'src/devices/gen3/reader.ts', reason: 'stored-preset dump READ (fn=0x03 request -> 0x77/0x78/0x79 chain) exposed on the VP4 reader; framing parser in devices/gen3/presetDump.ts' },
  ]),
});

// ── helpers ─────────────────────────────────────────────────────────────────

const sourceText = (module: string): string => {
  // Module ids are POSIX (`src/gen3/...`). Split and spread them into join so
  // the platform separator is chosen by `path.join` — never hand-build a
  // backslash path, which only exists on Windows (PACKAGE 28, finding #2).
  const path = join(REPO, ...module.split('/'));
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
};

const exportsSymbol = (text: string, symbol: string): boolean => {
  const decl = new RegExp(String.raw`export\s+(?:async\s+)?(?:function|const|let|class)\s+${symbol}\b`);
  if (decl.test(text)) return true;
  const named = new RegExp(String.raw`export\s*\{[^}]*\b${symbol}\b[^}]*\}`);
  return named.test(text);
};

function implementationAnchor(device: Device, op: CoverageOperation): { module: string; symbol?: string } | null {
  const key = `${device}:${op.id}`;
  const symbol = SYMBOL_ANCHORS[key];
  if (symbol !== undefined) return symbol;
  const rule = MODULE_RULES[device].find((r) => r.match.test(op.id));
  return rule ? { module: rule.module } : null;
}

/**
 * Ledger group ids are not single-operation keys, so the registry cannot carry
 * an assessment for them. `func:0x00/broadcast` is the only one today: the real
 * 0x7F any-model broadcast form has a builder+parser (`src/shared/identify.ts`),
 * but there is no registry slot to consult. That is "unassessed", not "unknown" —
 * the same reading case 5 already applies to a missing entry. Every other id is
 * normalized normally, so a malformed operation id still throws instead of
 * silently passing.
 */
const LEDGER_GROUP_IDS: ReadonlySet<string> = new Set(['func:0x00/broadcast']);

type AvailabilityEntry = (typeof DEVICE_PROFILES)[Device]['availability'][string];

function registryAssessment(device: Device, id: string): AvailabilityEntry | undefined {
  if (LEDGER_GROUP_IDS.has(id)) return undefined;
  return DEVICE_PROFILES[device].availability[normalizeOperationId(id)];
}

function recompute(device: CoverageDevice): Record<string, number> {
  const ops = device.operations;
  const byAvailability = (state: string): number => ops.filter((o) => o.availability === state).length;
  return {
    discovered: byAvailability('supported') + byAvailability('confirmed-unsupported'),
    implemented: ops.filter((o) => IMPLEMENTED.has(o.impl)).length,
    qualified: ops.filter((o) => o.facets['physical-qualification'] === 6).length,
    implementedAndQualified: ops.filter((o) => o.impl === 'implemented-and-qualified').length,
    libraryRecognizedNotEnabled: ops.filter((o) => RECOGNIZED.has(o.impl)).length,
  };
}

const cases: Array<() => void> = [];

// 1 ── the fixture is the reviewed artifact (provenance pinned)
cases.push(() => {
  const bytes = readFileSync(FIXTURE);
  // The contract is LF (root `.gitattributes`); a stale CRLF working copy would
  // otherwise masquerade as a changed ledger.
  assert(
    !bytes.includes(0x0d),
    'the coverage ledger is not LF — the repository line-ending contract (.gitattributes, eol=lf) is not applied to this working copy; re-checkout the file',
  );
  const sha = createHash('sha256').update(bytes).digest('hex');
  assert(
    sha === EXPECTED_LEDGER_SHA256,
    `the coverage ledger changed (${sha}); review the diff, update test/fixtures/multidevice/README.md and this constant, and re-run the regression suite`,
  );
  assert(LEDGER.schema === 'multidevice-core/coverage-matrix/1', `unexpected ledger schema ${LEDGER.schema}`);
  assert(Object.keys(LEDGER.devices).length === 5, 'the ledger must cover five devices');
  for (const device of DEVICES) {
    const d = LEDGER.devices[device];
    assert(d !== undefined, `missing device ${device}`);
    assert(d.universe.total === d.operations.length, `${device}: universe.total ${d.universe.total} != ${d.operations.length} operation rows`);
    const ids = new Set(d.operations.map((o) => o.id));
    assert(ids.size === d.operations.length, `${device}: duplicate operation ids`);
    for (const op of d.operations) {
      assert(AVAILABILITY_VOCABULARY.has(op.availability), `${device}/${op.id}: unknown availability "${op.availability}"`);
      assert(IMPL_VOCABULARY.has(op.impl), `${device}/${op.id}: unknown implementation status "${op.impl}"`);
      assert(typeof op.facets === 'object' && op.facets !== null, `${device}/${op.id}: missing facets`);
    }
  }
});

// 2 ── headline recomputation (the ledger cannot drift from its own rows)
cases.push(() => {
  for (const device of DEVICES) {
    const d = LEDGER.devices[device];
    const computed = recompute(d);
    for (const [metric, value] of Object.entries(computed)) {
      assert(
        d.headline[metric] === value,
        `${device}: headline.${metric} says ${d.headline[metric]}, the rows recompute to ${value}`,
      );
    }
    // No countingRules definition exists for this metric, so it is not
    // recomputed — but it must still be a number (floor-checked in case 4).
    assert(typeof d.headline['physicalAndSemanticKnown'] === 'number', `${device}: physicalAndSemanticKnown is not a number`);
  }
});

// 3 ── facet tally + byAvailability recomputation
cases.push(() => {
  for (const device of DEVICES) {
    const d = LEDGER.devices[device];
    const tally: Record<string, Record<string, number>> = {};
    for (const op of d.operations) {
      for (const [facet, grade] of Object.entries(op.facets)) {
        (tally[facet] ??= {})[String(grade)] = (tally[facet]?.[String(grade)] ?? 0) + 1;
      }
    }
    for (const [facet, expected] of Object.entries(d.facetCounts)) {
      const actual = tally[facet] ?? {};
      const expectedKeys = Object.keys(expected).sort();
      const actualKeys = Object.keys(actual).sort();
      assert(expectedKeys.join(',') === actualKeys.join(','), `${device}: facet "${facet}" grade keys ${actualKeys} != ${expectedKeys}`);
      for (const grade of expectedKeys) {
        assert(expected[grade] === actual[grade], `${device}: facet "${facet}" grade ${grade} says ${expected[grade]}, rows say ${actual[grade]}`);
      }
    }
    const byAvailability: Record<string, number> = {};
    for (const op of d.operations) byAvailability[op.availability] = (byAvailability[op.availability] ?? 0) + 1;
    const expectedAvailability = Object.fromEntries(Object.entries(d.universe.byAvailability).filter(([, v]) => v > 0));
    assert(
      JSON.stringify(Object.fromEntries(Object.entries(byAvailability).sort())) ===
        JSON.stringify(Object.fromEntries(Object.entries(expectedAvailability).sort())),
      `${device}: universe.byAvailability ${JSON.stringify(expectedAvailability)} != rows ${JSON.stringify(byAvailability)}`,
    );

    // The universe parts, recomputed from the ids (the rows are authoritative).
    const actualParts = {
      topLevel: d.operations.filter((o) => !o.id.includes('/sub:') && !o.id.startsWith('param:')).length,
      func1SubOps: d.operations.filter((o) => o.id.includes('/sub:')).length,
      parameterPlane: d.operations.filter((o) => o.id.startsWith('param:')).length,
    } as const;
    for (const field of ['topLevel', 'func1SubOps', 'parameterPlane'] as const) {
      const reconciliation = UNIVERSE_PART_RECONCILIATIONS.find((r) => r.device === device && r.field === field);
      if (reconciliation !== undefined) {
        assert(
          d.universe[field] === reconciliation.declared && actualParts[field] === reconciliation.actual,
          `${device}: universe.${field} reconciliation is stale (declared ${d.universe[field]}, actual ${actualParts[field]}, pinned ${reconciliation.declared}/${reconciliation.actual})`,
        );
        continue;
      }
      assert(d.universe[field] === actualParts[field], `${device}: universe.${field} says ${d.universe[field]}, the rows count ${actualParts[field]}`);
    }
    assert(
      actualParts.topLevel + actualParts.func1SubOps + actualParts.parameterPlane === d.universe.total,
      `${device}: recomputed universe parts do not add up to the total`,
    );
  }
});

// 4 ── no regression; growth is documented
cases.push(() => {
  const growth = new Set(COVERAGE_GROWTH_EVIDENCE.map((g) => `${g.device}:${g.metric}`));
  for (const device of DEVICES) {
    const headline = LEDGER.devices[device].headline;
    for (const [metric, floor] of Object.entries(COVERAGE_FLOOR[device])) {
      const value = headline[metric];
      assert(typeof value === 'number', `${device}: headline.${metric} is missing`);
      assert(value >= floor, `${device}: ${metric} regressed ${floor} -> ${value}`);
      if (value > floor) {
        const evidence = COVERAGE_GROWTH_EVIDENCE.find((g) => g.device === device && g.metric === metric);
        assert(evidence !== undefined && evidence.evidence.trim().length > 0, `${device}: ${metric} grew ${floor} -> ${value} without a COVERAGE_GROWTH_EVIDENCE line`);
        assert(growth.has(`${device}:${metric}`), `${device}: ${metric} growth evidence is not registered`);
      }
    }
  }
});

// 5 ── truthfulness: unsupported needs a basis; implemented is never "unknown"
cases.push(() => {
  for (const device of DEVICES) {
    for (const op of LEDGER.devices[device].operations) {
      if (op.availability === 'confirmed-unsupported') {
        const entry = registryAssessment(device, op.id);
        assert(entry !== undefined, `${device}/${op.id}: coverage says confirmed-unsupported, the registry has no assessment (unknown != unsupported)`);
        assert(entry.state === 'confirmed-unsupported', `${device}/${op.id}: registry says ${entry.state}, coverage says confirmed-unsupported`);
        assert(
          typeof entry.unsupportedBasis === 'string' && entry.unsupportedBasis.length > 10,
          `${device}/${op.id}: confirmed-unsupported without a build-scoped unsupportedBasis`,
        );
      }
      if (IMPLEMENTED.has(op.impl)) {
        // Only an EXPLICIT registry assessment can contradict an implementation
        // claim; no entry means "unassessed" (the registry is not yet complete —
        // C10 remains), which is not the same statement as "unknown".
        const explicit = registryAssessment(device, op.id);
        if (explicit !== undefined) {
          assert(
            explicit.state !== 'unknown' && explicit.state !== 'discovery-blocked',
            `${device}/${op.id}: implemented (${op.impl}) but the registry explicitly marks it ${explicit.state}`,
          );
        }
      }
    }
  }
});

// 6 ── every implemented claim maps to a shipped builder/parser surface
cases.push(() => {
  const problems: string[] = [];
  for (const device of DEVICES) {
    for (const op of LEDGER.devices[device].operations) {
      if (!IMPLEMENTED.has(op.impl)) continue;
      const anchor = implementationAnchor(device, op);
      if (anchor === null) {
        problems.push(`${device}/${op.id}: no implementation anchor (declarative contract or module)`);
        continue;
      }
      const text = sourceText(anchor.module);
      if (text.length === 0) {
        problems.push(`${device}/${op.id}: anchored module ${anchor.module} does not exist`);
        continue;
      }
      if (anchor.symbol !== undefined && !exportsSymbol(text, anchor.symbol)) {
        problems.push(`${device}/${op.id}: qualified claim, but ${anchor.module} does not export ${anchor.symbol}`);
      }
      if (anchor.symbol === undefined && !/export\s+(?:async\s+)?(?:function|const|class)/.test(text)) {
        problems.push(`${device}/${op.id}: anchored module ${anchor.module} exports no code`);
      }
    }
  }
  assert(problems.length === 0, `implementation anchors are missing or stale:\n  ${problems.join('\n  ')}`);

  // Strongest claims carry the strongest anchor.
  for (const device of DEVICES) {
    for (const op of LEDGER.devices[device].operations) {
      if (op.impl !== 'implemented-and-qualified') continue;
      assert(
        SYMBOL_ANCHORS[`${device}:${op.id}`] !== undefined,
        `${device}/${op.id}: implemented-and-qualified without an exported-symbol anchor`,
      );
    }
  }
});

// 7 ── registry <-> ledger agreement, with the named reconciliation
cases.push(() => {
  const problems: string[] = [];
  for (const device of DEVICES) {
    const profile = DEVICE_PROFILES[device];
    const ops = new Map(LEDGER.devices[device].operations.map((op) => [op.id, op]));
    for (const [key, entry] of Object.entries(profile.availability)) {
      const op = ops.get(key);
      const reconciliation = PRESENCE_VS_SEMANTICS.find((r) => r.device === device && r.id === key);
      if (op === undefined) {
        const documented = REGISTRY_ONLY.some((r) => r.device === device && r.id === key);
        if (!documented) problems.push(`${device}: registry-only ${key} (${entry.state}) is not in REGISTRY_ONLY`);
        continue;
      }
      if (op.availability === entry.state) continue;
      if (reconciliation !== undefined) {
        if (op.availability !== reconciliation.coverage || entry.state !== reconciliation.registry) {
          problems.push(`${device}/${key}: reconciliation expects coverage ${reconciliation.coverage} / registry ${reconciliation.registry}, got ${op.availability} / ${entry.state}`);
        }
        const hex = key.includes('/sub:') ? key.split('/sub:')[1]! : key.replace('func:', '');
        const explained = profile.unknowns.some((u) => u.what.toLowerCase().includes(hex.toLowerCase()));
        if (!explained) problems.push(`${device}/${key}: state divergence is not explained by the profile's unknowns list`);
        continue;
      }
      problems.push(`${device}/${key}: registry says ${entry.state}, coverage says ${op.availability}`);
    }
    // Every documented registry-only entry must still exist (the list is a ledger).
    for (const r of REGISTRY_ONLY.filter((r) => r.device === device)) {
      if (profile.availability[r.id] === undefined) problems.push(`${device}: REGISTRY_ONLY names ${r.id}, but the registry no longer assesses it`);
    }
    // The reverse direction: a ledger row the registry explicitly quantifies must
    // not contradict it (e.g. ledger unknown, registry supported).
    for (const op of LEDGER.devices[device].operations) {
      const entry = profile.availability[op.id];
      if (entry === undefined) continue;
      if (op.availability === entry.state) continue;
      if (PRESENCE_VS_SEMANTICS.some((r) => r.device === device && r.id === op.id)) continue;
      problems.push(`${device}/${op.id}: coverage says ${op.availability}, registry says ${entry.state}`);
    }
    // Every documented reconciliation must still be a real divergence.
    for (const r of PRESENCE_VS_SEMANTICS.filter((r) => r.device === device)) {
      const op = ops.get(r.id);
      if (op === undefined) problems.push(`${device}: PRESENCE_VS_SEMANTICS names ${r.id}, but the ledger has no row`);
      else if (op.availability === 'unknown') problems.push(`${device}: ${r.id} reconciliation is stale — the ledger now says unknown`);
    }
  }
  assert(problems.length === 0, `registry and coverage disagree:\n  ${problems.join('\n  ')}`);
});

// 8 ── the three package-18 gaps are reconciled, with their evidence line
cases.push(() => {
  const fm3 = DEVICE_PROFILES.fm3;
  const fm9 = DEVICE_PROFILES.fm9;
  for (const id of ['func:0x01/sub:0x4C', 'func:0x5D', 'func:0x5E', 'func:0x5F']) {
    const entry = fm3.availability[id];
    assert(entry !== undefined, `FM3 ${id}: gap not reconciled (no availability entry)`);
    assert(entry.state === 'supported', `FM3 ${id}: expected supported, got ${entry.state}`);
    assert(entry.src.length > 10, `FM3 ${id}: no evidence line on the reconciled entry`);
  }
  assert(fm3.availability['func:0x01/sub:0x4C']!.pv === true, 'FM3 0x4C must keep its physical-validation flag (telemetry is present-validated)');
  assert(fm3.availability['func:0x5D']!.src.includes('triad'), 'FM3 0x5D evidence must name the transfer triad');
  for (const id of ['func:0x67', 'func:0x68', 'func:0x69']) {
    const entry = fm9.availability[id];
    assert(entry !== undefined, `FM9 ${id}: gap not reconciled (no availability entry)`);
    assert(entry.state === 'supported', `FM9 ${id}: ARCHITECTURE §7.2 says the FullRes family is live, expected supported, got ${entry.state}`);
    assert(entry.src.includes('ARCHITECTURE'), `FM9 ${id}: evidence must cite ARCHITECTURE §7.2`);
  }
});

export const COVERAGE_REGRESSION_CASE_COUNT = cases.length;

export function runCoverageRegressionTests(): void {
  const failed: string[] = [];
  for (const run of cases) {
    try {
      run();
    } catch (err) {
      failed.push((err as Error).message);
    }
  }
  if (failed.length > 0) throw new Error(failed.join('\n'));
  console.log(`  core/registry/coverage-regression: ${cases.length} cases PASS (ledger recompute, floor, unsupported bases, anchors, registry agreement, gap pins)`);
}
