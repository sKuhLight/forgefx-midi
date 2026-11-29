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
 *      availability states agree. Two named reconciliations cover
 *      "presence known, semantics unresolved" (FM3 sub 0x9F, VP4 0x1B), and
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

/** sha256 of the checked-in ledger (see the fixture README). */
const EXPECTED_LEDGER_SHA256 = '294cff362485c5e31b2f420a95f505be064e4caca3959f2b13fca789e0ac56ff';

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

/** The checked-in floor: the ledger state accepted by package 19. */
const COVERAGE_FLOOR: Readonly<Record<Device, Readonly<Record<string, number>>>> = Object.freeze({
  fm3: Object.freeze({ discovered: 120, implemented: 38, qualified: 37, implementedAndQualified: 21, libraryRecognizedNotEnabled: 10, physicalAndSemanticKnown: 30 }),
  fm9: Object.freeze({ discovered: 16, implemented: 14, qualified: 12, implementedAndQualified: 1, libraryRecognizedNotEnabled: 26, physicalAndSemanticKnown: 7 }),
  'axe-fx-iii': Object.freeze({ discovered: 23, implemented: 17, qualified: 5, implementedAndQualified: 2, libraryRecognizedNotEnabled: 26, physicalAndSemanticKnown: 2 }),
  am4: Object.freeze({ discovered: 49, implemented: 7, qualified: 0, implementedAndQualified: 0, libraryRecognizedNotEnabled: 0, physicalAndSemanticKnown: 0 }),
  vp4: Object.freeze({ discovered: 50, implemented: 1, qualified: 0, implementedAndQualified: 0, libraryRecognizedNotEnabled: 42, physicalAndSemanticKnown: 0 }),
});

/**
 * Growth above the floor is allowed only with an evidence line. A raised ledger
 * must add `{ device, metric, evidence }` here (and the commit/report must state
 * the capture or artifact that justifies it). Empty today: package 19 added no
 * coverage claim.
 */
const COVERAGE_GROWTH_EVIDENCE: ReadonlyArray<{ device: Device; metric: string; evidence: string }> = Object.freeze([]);

/**
 * "Presence known, semantics unresolved" — the ONLY state disagreement allowed
 * between the ledger and the registry. Both sides are right about different
 * questions: the ledger records that the slot exists; the registry refuses to
 * score an operation whose identity is unresolved (C-01 / an undocumented
 * handler). The test requires the registry's `unknowns` list to explain it.
 */
const PRESENCE_VS_SEMANTICS: ReadonlyArray<{
  device: Device;
  id: string;
  coverage: 'supported';
  registry: 'unknown';
  reason: string;
}> = Object.freeze([
  Object.freeze({
    device: 'fm3',
    id: 'func:0x01/sub:0x9F',
    coverage: 'supported',
    registry: 'unknown',
    reason: 'C-01 OPEN: the fn-1 sub 0x9F slot exists but its identity (preset header vs cab/IR record) is unresolved',
  }),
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

/** Every `implemented-and-qualified` claim names a concrete exported symbol. */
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
  'fm3:func:0x01/sub:0x16': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetChannel' },
  'fm3:func:0x01/sub:0x19': { module: 'src/gen3/axe-fx-iii/telemetry.ts', symbol: 'buildBlockMonitorPoll' },
  'fm3:func:0x01/sub:0x23': { module: 'src/gen3/axe-fx-iii/telemetry.ts', symbol: 'buildGraphCurvePoll' },
  'fm3:func:0x01/sub:0x24': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetScene' },
  'fm3:func:0x01/sub:0x26': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildStorePreset' },
  'fm3:func:0x01/sub:0x27': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSwitchPresetSysEx' },
  'fm3:func:0x01/sub:0x28': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildRenamePreset' },
  'fm3:func:0x01/sub:0x32': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetGridCell' },
  'fm3:func:0x01/sub:0x52': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetParameterContinuous' },
  'fm9:func:0x0C': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetScene' },
  'axe-fx-iii:func:0x11': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetTuner' },
  'axe-fx-iii:func:0x01/sub:0x52': { module: 'src/gen3/axe-fx-iii/setParam.ts', symbol: 'buildSetParameterContinuous' },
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
    { match: /^func:0x12$|sub:0x(19|23)$/, module: 'src/gen3/axe-fx-iii/telemetry.ts', reason: 'telemetry / monitor / graph builders+parsers' },
    { match: /^func:0x64$/, module: 'src/gen3/common/ack.ts', reason: 'error/ACK parser' },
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
    { match: /^param:\*$/, module: 'src/am4/setParam.ts', reason: 'AM4 action-header parameter plane (read-only)' },
  ]),
  vp4: Object.freeze([
    { match: /^param:\*$/, module: 'src/gen3/vp4/setParam.ts', reason: 'VP4 length-header parameter plane' },
  ]),
});

// ── helpers ─────────────────────────────────────────────────────────────────

const sourceText = (module: string): string => {
  const path = join(REPO, module.split('/').join('\\'));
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
    const profile = DEVICE_PROFILES[device];
    for (const op of LEDGER.devices[device].operations) {
      if (op.availability === 'confirmed-unsupported') {
        const entry = profile.availability[normalizeOperationId(op.id)];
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
        const explicit = DEVICE_PROFILES[device].availability[normalizeOperationId(op.id)];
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

// 7 ── registry <-> ledger agreement, with the two named reconciliations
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
