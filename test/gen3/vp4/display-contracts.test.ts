/**
 * VP4 display contracts — qualify every parameter honestly.
 *
 * The VP4 catalog has 1,267 wire params and **0 calibrations**: the editor
 * declares no knob min/max/default/step and no scaling word, and VP4-F7 (the
 * 5-septet float bit order) is still open. What the editor DOES give is display
 * metadata — labels (canonical + per-context), widget kinds, and six meter
 * scales (9 dB ranges).
 *
 * This suite enforces the honesty contract:
 *   1. every VP4 param is EITHER explicitly calibrated with numeric bounds and a
 *      cited evidence source, OR explicitly unqualified with raw passthrough —
 *      never a guessed value (today: 1,267/1,267 unqualified, 0 calibrated);
 *   2. the catalogue itself stays uncalibrated (`unit: 'unverified'`, no
 *      displayMin/displayMax/scaling anywhere);
 *   3. the recovered display facts are exact: one contract per param, catalogue
 *      labels + editor label alternates + widget kinds, 924 labelled / 343
 *      unlabelled, and the six meter controls / nine dB ranges verbatim;
 *   4. a meter scale is never presented as a knob calibration (never copied onto
 *      displayMin/displayMax, never used to derive a scale);
 *   5. the committed JSON mirrors the source.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  VP4_CALIBRATED_DISPLAY,
  VP4_DISPLAY_CONTRACTS,
  VP4_DISPLAY_SOURCE,
  VP4_DISPLAY_UNQUALIFIED_REASON,
  VP4_METER_CONTROLS,
  VP4_METER_RANGE_COUNT,
  vp4DisplayContract,
  vp4IsDisplayCalibrated,
  vp4MeterControl,
} from '../../../src/gen3/vp4/displayContracts.js';
import { VP4_PARAMS, VP4_UNHOSTABLE_FAMILIES } from '../../../src/gen3/vp4/index.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CATALOG = join(ROOT, 'catalog');

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`[gen3/vp4/display-contracts] ${msg}`);
}

function eq<T>(actual: T, expected: T, msg: string): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`[gen3/vp4/display-contracts] ${msg}: got ${a}, want ${b}`);
}

const CASES: Array<() => void> = [];

// ── 1. One contract per wire param, in catalogue order ───────────────────────

CASES.push(() => {
  eq(VP4_PARAMS.length, 1267, 'VP4 wire params');
  eq(VP4_DISPLAY_CONTRACTS.length, VP4_PARAMS.length, 'one display contract per wire param');
  const names = new Set<string>();
  for (let i = 0; i < VP4_PARAMS.length; i++) {
    const p = VP4_PARAMS[i]!;
    const c = VP4_DISPLAY_CONTRACTS[i]!;
    eq([c.name, c.family, c.paramId], [p.name, p.family, p.paramId], `contract ${i} matches VP4_PARAMS`);
    assert(!names.has(c.name), `duplicate contract name ${c.name}`);
    names.add(c.name);
    assert(!(VP4_UNHOSTABLE_FAMILIES as readonly string[]).includes(c.family), `${c.name}: quarantined family leaked into the display surface`);
  }
  eq(vp4DisplayContract('BLOCK_LEVEL')?.paramId, 0, 'lookup by symbol');
  eq(vp4DisplayContract('NOPE'), undefined, 'unknown symbol has no contract');
});

// ── 2. The either/or honesty gate ────────────────────────────────────────────

CASES.push(() => {
  // (a) the calibration table is empty today …
  eq(VP4_CALIBRATED_DISPLAY.length, 0, 'no VP4 param has an evidenced display calibration');
  // … and its shape admits nothing softer than bounds + cited evidence.
  for (const c of VP4_CALIBRATED_DISPLAY) {
    assert(c.evidence.length > 20, `${c.name}: a calibration must cite its evidence`);
    assert(Number.isFinite(c.displayMin) && Number.isFinite(c.displayMax) && c.displayMax > c.displayMin, `${c.name}: calibration bounds`);
  }

  // (b) every param is explicitly unqualified raw passthrough.
  for (const c of VP4_DISPLAY_CONTRACTS) {
    eq(c.calibration, 'unqualified', `${c.name}: calibration state`);
    eq(c.rawPassthrough, true, `${c.name}: raw passthrough`);
    eq(vp4IsDisplayCalibrated(c.name), false, `${c.name}: not calibrated`);
    // No guessed value can hide: the contract type has no numeric display field.
    assert(!('displayMin' in c) && !('displayMax' in c) && !('scaling' in c) && !('unit' in c), `${c.name}: contract carries a calibration field`);
    assert(!('paramIdUnknown' in c), `${c.name}: unknown sentinel`);
  }

  // Exactly one of the two arms for every param — never both, never neither.
  const calibrated = new Set(VP4_CALIBRATED_DISPLAY.map((c) => c.name));
  for (const p of VP4_PARAMS) {
    const hasContract = vp4DisplayContract(p.name) !== undefined;
    const isCalibrated = calibrated.has(p.name);
    assert(hasContract !== isCalibrated, `${p.name}: must be exactly one of calibrated / unqualified`);
  }
  assert(VP4_DISPLAY_UNQUALIFIED_REASON.includes('VP4-F7'), 'the unqualified reason must name the open VP4-F7 item');
  assert(VP4_DISPLAY_SOURCE.includes('v1.01.12'), 'the source must name the editor build');
});

// ── 3. The catalogue itself stays uncalibrated ───────────────────────────────

CASES.push(() => {
  for (const p of VP4_PARAMS) {
    eq(p.unit, 'unverified', `${p.name}: unit must stay unverified`);
    assert(!('displayMin' in p) && !('displayMax' in p) && !('scaling' in p), `${p.name}: catalogue row carries a calibration`);
  }
});

// ── 4. Recovered labels: 924 labelled, 343 honestly unlabelled ───────────────

CASES.push(() => {
  const labelled = VP4_DISPLAY_CONTRACTS.filter((c) => c.displayLabel !== null);
  const unlabelled = VP4_DISPLAY_CONTRACTS.filter((c) => c.displayLabel === null);
  eq(labelled.length, 924, 'catalogue-labelled VP4 params');
  eq(unlabelled.length, 343, 'editor-unlabelled VP4 params');
  assert(unlabelled.every((c) => c.editorLabel === null), 'every unlabelled param has no editor label either (nothing to fill)');

  let divergent = 0;
  for (const c of labelled) {
    assert(c.editorLabel !== null && c.editorLabel.length > 0, `${c.name}: editor label`);
    assert(c.labelAlternates !== undefined && c.labelAlternates.length > 0, `${c.name}: label alternates`);
    // The catalogue's label is one of the editor's real context labels.
    assert(c.labelAlternates!.some((a) => a.label === c.displayLabel), `${c.name}: catalogue label "${c.displayLabel}" is not an editor context label`);
    for (const a of c.labelAlternates!) {
      assert(a.label.length > 0 && Number.isInteger(a.contexts) && a.contexts > 0, `${c.name}: bad alternate ${JSON.stringify(a)}`);
    }
    if (c.displayLabel !== c.editorLabel) divergent += 1;
  }
  // 46 context divergences exist across all 1,030 labelled ids in the mine; 43
  // survive the six-family quarantine into the 1,267-param surface. Both labels
  // are real editor contexts — never "correct" one into the other.
  eq(divergent, 43, 'catalogue-label / editor-canonical divergences in the surface');

  // Known per-context flattening cases, verbatim.
  eq(
    VP4_DISPLAY_CONTRACTS.find((c) => c.name === 'DELAY_TIME')?.labelAlternates?.map((a) => [a.label, a.contexts]),
    [['Time', 13], ['Time L', 2], ['Head 1 Time', 1]],
    'DELAY_TIME context labels',
  );
  eq(
    VP4_DISPLAY_CONTRACTS.find((c) => c.name === 'PEQ_GAIN1')?.editorLabel,
    'Gain 1',
    'PEQ_GAIN1 editor label',
  );
});

// ── 5. Recovered widget kinds ────────────────────────────────────────────────

CASES.push(() => {
  const withKinds = VP4_DISPLAY_CONTRACTS.filter((c) => c.widgetKinds !== undefined);
  eq(withKinds.length, 994, 'params with an editor widget kind');
  for (const c of withKinds) {
    assert(c.widgetKinds!.length > 0, `${c.name}: empty widget list`);
    for (const k of c.widgetKinds!) {
      assert(k.kind.length > 0 && Number.isInteger(k.contexts) && k.contexts > 0, `${c.name}: bad widget ${JSON.stringify(k)}`);
    }
  }
  eq(
    VP4_DISPLAY_CONTRACTS.find((c) => c.name === 'BLOCK_LEVEL')?.widgetKinds?.map((k) => k.kind),
    ['knob', 'sliderExpert', 'knobCompact', 'knobSmall'],
    'BLOCK_LEVEL widget kinds',
  );
  // Every meter control's widget kind is a meter.
  for (const m of VP4_METER_CONTROLS) {
    const c = vp4DisplayContract(m.name)!;
    assert(c.meterScale === true, `${m.name}: meterScale flag`);
    assert(c.widgetKinds!.every((k) => k.kind.startsWith('meter')), `${m.name}: widget kinds must all be meters`);
  }
  // No non-meter contract claims a meter scale.
  for (const c of VP4_DISPLAY_CONTRACTS) {
    if (c.meterScale !== true) continue;
    assert(vp4MeterControl(c.name) !== undefined, `${c.name}: meterScale without a meter-scale entry`);
  }
  eq(VP4_DISPLAY_CONTRACTS.filter((c) => c.meterScale === true).length, 6, 'meter-flagged contracts');
});

// ── 6. The six meter controls / nine dB ranges are verbatim, and only meters ──

CASES.push(() => {
  eq(VP4_METER_CONTROLS.length, 6, 'meter controls');
  eq(VP4_METER_RANGE_COUNT, 9, 'meter dB ranges');
  const expected = [
    ['COMP_GAINMONITOR', 'COMP', 31, [[-30, 30], [-40, 0], [-40, 40], [0, 40]]],
    ['FILTER_DETMON', 'FILTER', 38, [[-40, 0]]],
    ['GATE_GAINMONITOR', 'GATE', 18, [[-60, 0]]],
    ['INPUT_GAINMONITOR', 'INPUT', 16, [[-60, 0]]],
    ['OUTPUT_VUL', 'OUTPUT', 22, [[-40, 6]]],
    ['OUTPUT_VUR', 'OUTPUT', 23, [[-40, 6]]],
  ] as const;
  eq(
    VP4_METER_CONTROLS.map((m) => [m.name, m.family, m.paramId, m.ranges.map((r) => [r.minDb, r.maxDb])]),
    expected,
    'meter controls + ranges (editor param_db, verbatim)',
  );
  for (const m of VP4_METER_CONTROLS) {
    const p = VP4_PARAMS.find((x) => x.name === m.name)!;
    eq([p.family, p.paramId], [m.family, m.paramId], `${m.name}: address matches VP4_PARAMS`);
    eq(m.calibration, 'unqualified', `${m.name}: a meter scale is not a calibration`);
    assert(m.note.includes('Not the knob calibration'), `${m.name}: note must disclaim the knob calibration`);
    assert(m.source === VP4_DISPLAY_SOURCE, `${m.name}: source`);
    for (const r of m.ranges) {
      assert(Number.isFinite(r.minDb) && Number.isFinite(r.maxDb) && r.minDb < r.maxDb, `${m.name}: range ${JSON.stringify(r)}`);
      assert(r.minDb >= -120 && r.maxDb <= 60, `${m.name}: implausible dB range ${JSON.stringify(r)}`);
    }
  }

  // The meter scale is NEVER copied onto the param as a display range.
  for (const p of VP4_PARAMS) {
    if (!('displayMin' in p) && !('displayMax' in p)) continue;
    throw new Error(`[gen3/vp4/display-contracts] ${p.name}: meter scale leaked into the param`);
  }
});

// ── 7. Committed catalog mirrors the source + the schema doc ─────────────────

CASES.push(() => {
  interface CatalogFile {
    device: string;
    data: Record<string, unknown>;
  }
  const cat = JSON.parse(readFileSync(join(CATALOG, 'vp4.json'), 'utf8')) as CatalogFile;
  eq(cat.device, 'vp4', 'vp4.json device');
  eq(cat.data.VP4_DISPLAY_CONTRACTS, JSON.parse(JSON.stringify(VP4_DISPLAY_CONTRACTS)), 'vp4.json display contracts mirror the source');
  eq(cat.data.VP4_METER_CONTROLS, JSON.parse(JSON.stringify(VP4_METER_CONTROLS)), 'vp4.json meter controls mirror the source');

  const doc = readFileSync(join(ROOT, 'docs', 'CATALOG-SCHEMA.md'), 'utf8');
  assert(doc.includes('VP4_DISPLAY_CONTRACTS'), 'CATALOG-SCHEMA.md must document VP4_DISPLAY_CONTRACTS');
  assert(doc.includes('VP4_METER_CONTROLS'), 'CATALOG-SCHEMA.md must document VP4_METER_CONTROLS');
  assert(doc.includes('unqualified'), 'CATALOG-SCHEMA.md must state the unqualified display state');
});

/** 7 cases over 1,267 display contracts + 6 meter controls. */
export const VP4_DISPLAY_CONTRACTS_CASE_COUNT = CASES.length;

export function runVp4DisplayContractTests(): void {
  for (const c of CASES) c();
}
