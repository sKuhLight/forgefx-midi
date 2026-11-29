/**
 * VP4 correctness pins (W-CORE C13, package 14).
 *
 * Three device-true facts, each of which the pre-package code could silently
 * get wrong:
 *
 *  1. TOPOLOGY — the VP4 is a serial 4-slot chain, never a grid. The profile
 *     says `linear`; the writer refuses `set_block` before any generic write
 *     gate; the grid builders refuse model 0x14 (and 0x15 / slot_model
 *     `linear`) instead of defaulting to 6 rows.
 *  2. ENUMS — the type labels are the VP4 firmware's own model-name records,
 *     not the AM4 editor lists they used to borrow (C13 #4).
 *  3. CATALOG — the six families the VP4 cannot host are quarantined behind
 *     the descriptor/profile instead of leaking through a raw export (C9/C13 #5).
 */
import {
  VP4_DESCRIPTOR,
  FM3_DESCRIPTOR,
  FM9_DESCRIPTOR,
  AXEFX3_DESCRIPTOR,
} from '../../../src/devices/gen3/index.js';
import {
  VP4_PARAMS_BY_FAMILY,
  VP4_UNHOSTABLE_FAMILIES,
  VP4_MINE_PARAMS_BY_FAMILY_RAW,
  VP4_DEVICE_TRUE_ENUM_FALLBACKS,
  VP4_FIRMWARE_MODEL_NAMES,
  VP4_MODEL_NAME_EVIDENCE,
  vp4FamilyParams,
  isVp4FamilyQuarantined,
} from '../../../src/gen3/vp4/index.js';
import {
  DRIVE_TYPES_VALUES,
  REVERB_TYPES_VALUES,
  CHORUS_TYPES_VALUES,
  FLANGER_TYPES_VALUES,
  COMPRESSOR_TYPES_VALUES,
} from '../../../src/am4/cacheEnums.js';
import type { DispatchCtx } from '../../../src/core/protocol-generic/types.js';

const VP4 = 0x14;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: ${a} !== expected ${e}`);
}

const cases: Array<() => void | Promise<void>> = [];

// ── 1. topology ──────────────────────────────────────────────────────────────

cases.push(() => {
  const caps = VP4_DESCRIPTOR.capabilities;
  eq(caps.slot_model, 'linear', 'VP4 slot_model');
  eq((caps as { grid?: unknown }).grid, undefined, 'VP4 has no grid dimensions');
  eq(caps.slot_count, 4, 'VP4 serial slot count');
  eq(caps.has_block_instances, false, 'VP4 is single-instance per slot');
  eq(caps.scene_count, 4, 'VP4 scene count');
});

cases.push(() => {
  // The grid devices must keep their grids (regression guard).
  eq(AXEFX3_DESCRIPTOR.capabilities.slot_model, 'grid', 'III slot_model');
  eq(AXEFX3_DESCRIPTOR.capabilities.grid, { rows: 6, cols: 14 }, 'III grid');
  eq(FM9_DESCRIPTOR.capabilities.grid, { rows: 6, cols: 14 }, 'FM9 grid');
  eq(FM3_DESCRIPTOR.capabilities.grid, { rows: 4, cols: 12 }, 'FM3 grid');
});

cases.push(async () => {
  // set_block refuses at the topology layer, before the generic write gate.
  let message = '';
  try {
    await VP4_DESCRIPTOR.writer.setBlock!(
      {} as unknown as DispatchCtx,
      { row: 1, col: 1 },
      { block_type: 'drive' },
    );
  } catch (err) {
    message = err instanceof Error ? err.message : String(err);
  }
  assert(/no grid/i.test(message), `VP4 setBlock must refuse on topology; got: ${message || '(no throw)'}`);
});

// ── 2. device-true enums ─────────────────────────────────────────────────────

const FAMILY_BY_SYMBOL: Readonly<Record<string, keyof typeof VP4_FIRMWARE_MODEL_NAMES>> = {
  REVERB_TYPE: 'reverb',
  CHORUS_TYPE: 'chorus',
  FLANGER_TYPE: 'flanger',
  COMP_TYPE: 'comp',
  FUZZ_TYPE: 'drive',
};

cases.push(() => {
  for (const [symbol, family] of Object.entries(FAMILY_BY_SYMBOL)) {
    const table = VP4_DEVICE_TRUE_ENUM_FALLBACKS[symbol];
    assert(table !== undefined, `${symbol}: fallback table missing`);
    const names = new Set(VP4_FIRMWARE_MODEL_NAMES[family]);
    for (const label of Object.values(table)) {
      assert(names.has(label), `${symbol}: "${label}" is not a firmware model name (${family})`);
    }
  }
});

cases.push(() => {
  // The lists are the device's own vocabulary: spot-check names that only the
  // VP4 image carries (and that the AM4 tables do not).
  for (const name of ['Griddle Cake', 'Klone Chiron', 'Megaverb', 'Graphite Copy Delay']) {
    assert(
      Object.values(VP4_FIRMWARE_MODEL_NAMES).some((list) => list.includes(name)),
      `firmware vocabulary must include "${name}"`,
    );
  }
  eq(VP4_FIRMWARE_MODEL_NAMES.drive[0], 'Rat Distortion', 'drive list starts at the firmware table head');
  eq(VP4_FIRMWARE_MODEL_NAMES.reverb[0], 'Reverb Pre-Swell', 'reverb list starts at the firmware table head');
  eq(VP4_MODEL_NAME_EVIDENCE.imageSha256.length, 64, 'model-name evidence pins the image sha256');
});

cases.push(() => {
  // NOT the AM4 fallback: the tables must not be object-identical, and the
  // vocabulary must differ from the AM4's on most families (COMP is shared
  // gen-3 vocabulary, which is why the firmware-source check above matters).
  const pairs: Array<[string, Readonly<Record<number, string>>]> = [
    ['REVERB_TYPE', REVERB_TYPES_VALUES],
    ['CHORUS_TYPE', CHORUS_TYPES_VALUES],
    ['FLANGER_TYPE', FLANGER_TYPES_VALUES],
    ['COMP_TYPE', COMPRESSOR_TYPES_VALUES],
    ['FUZZ_TYPE', DRIVE_TYPES_VALUES],
  ];
  let differing = 0;
  for (const [symbol, am4] of pairs) {
    const vp4 = VP4_DEVICE_TRUE_ENUM_FALLBACKS[symbol];
    assert(vp4 !== undefined, `${symbol}: missing`);
    assert(vp4 !== am4, `${symbol}: still the AM4 table object`);
    if (Object.keys(vp4).some((ord) => vp4[Number(ord)] !== am4[Number(ord)])) differing += 1;
  }
  assert(differing >= 4, `at least 4/5 type tables must differ from the AM4 labels (got ${differing})`);
  // A concrete pin: the VP4 reverb vocabulary is firmware-derived, so an
  // AM4-only spelling must not appear.
  const vp4Reverb = Object.values(VP4_DEVICE_TRUE_ENUM_FALLBACKS.REVERB_TYPE!);
  assert(!vp4Reverb.includes(REVERB_TYPES_VALUES[0]), 'VP4 reverb must not reuse the AM4 ordinal-0 label');
  assert(vp4Reverb.includes('Megaverb'), 'VP4 reverb table carries Megaverb');
});

cases.push(() => {
  // DELAY_TYPE is deliberately still the gen-3 routing selector (8 entries),
  // not the delay-model table; the recovered model names are exposed separately.
  const delayType = VP4_DEVICE_TRUE_ENUM_FALLBACKS.DELAY_TYPE!;
  eq(Object.keys(delayType).length, 8, 'DELAY_TYPE stays the 8-entry routing selector');
  eq(delayType[0], 'MONO', 'DELAY_TYPE ordinal 0');
  assert(VP4_FIRMWARE_MODEL_NAMES.delay.includes('Graphite Copy Delay'), 'delay model names are exposed separately');
});

// ── 3. catalogue quarantine ──────────────────────────────────────────────────

cases.push(() => {
  for (const family of VP4_UNHOSTABLE_FAMILIES) {
    assert(!(family in VP4_PARAMS_BY_FAMILY), `${family}: must not leak through the filtered view`);
    assert(family in VP4_MINE_PARAMS_BY_FAMILY_RAW, `${family}: raw mine must still carry it (quarantine is real)`);
    assert(isVp4FamilyQuarantined(family.toLowerCase()), `${family}: quarantine predicate`);
    let threw = false;
    try { vp4FamilyParams(family); } catch { threw = true; }
    assert(threw, `${family}: vp4FamilyParams must throw`);
  }
});

cases.push(() => {
  // A hostable family still resolves, and the descriptor's block surface has
  // no amp/cab (amp is absent; cab is gated while OPEN — not asserted absent).
  assert(vp4FamilyParams('DELAY').length > 0, 'DELAY params resolve');
  for (const slug of ['amp', 'cab']) {
    assert(!(slug in VP4_DESCRIPTOR.blocks), `VP4 descriptor must not expose the ${slug} block`);
  }
  assert(
    VP4_DESCRIPTOR.capabilities.verification?.includes('cab/IR surface is an OPEN question') === true,
    'VP4 capability note must keep cab/IR OPEN',
  );
});

export async function runVp4CorrectnessTests(): Promise<void> {
  for (const c of cases) await c();
  console.log(`  vp4/correctness: ${VP4_CORRECTNESS_CASE_COUNT} cases PASS`);
}

export const VP4_CORRECTNESS_CASE_COUNT = cases.length;
