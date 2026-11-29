/**
 * catalog/editor-supplementary — tier-C data must stay wire-less.
 *
 * The `editor_supplementary` catalog section (and the three source modules it
 * mirrors) carries editor-derived metadata the wire catalog has no address for.
 * The honesty contract this suite enforces:
 *
 *   1. **No tier-C entry has a wire id.** The entry shape has no `paramId` key
 *      (compile-time, `EditorSupplementaryEntryHasNoParamId`), `wirePid` is the
 *      literal `null`, and `wire.state` is `'unresolved'` with a stated reason.
 *      Runtime `'paramId' in entry` is false for every entry.
 *   2. **Tier C never leaks into a wire surface.** No supplementary editor id
 *      appears in `PARAMS` / `PARAM_BY_KEY` (III), `VP4_PARAMS`, `FM9_PARAMS` or
 *      `KNOWN_PARAMS` (AM4), and the three tables keep their committed sizes.
 *   3. **Enum vocabularies are untouched.** The per-ordinal device vocabularies
 *      keep their exact list counts and spot values; the VP4 display-only type
 *      tables are NOT merged into `VP4_DEVICE_TRUE_ENUM_FALLBACKS`.
 *   4. **FM9's 11 tier-B joins carry their provenance.** They are ordinary
 *      `FM9_PARAMS` rows (`evidenceClass: 'device-cache-resolved'`,
 *      `hardwareVerified: false`), and `DELAY_DRYDIFFUSE` is 90 — never the
 *      III's 88 (`DELAY_HOLDFDBK` here).
 *   5. **The committed JSON matches the source and the documented shape.**
 *      Section presence/counts per device, the schema/wire-id markers, no
 *      `paramId` anywhere in the serialized section, and the schema doc.
 *
 * Counts pinned here are the shipped counts at this commit; changing them is a
 * deliberate act, not drift.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EDITOR_SUPPLEMENTARY_CONSUMER_NOTE,
  EDITOR_SUPPLEMENTARY_SCHEMA,
  type EditorSupplementaryEntry,
  type EditorSupplementarySection,
} from '../../src/editorSupplementary.js';
import { AM4_EDITOR_SUPPLEMENTARY, KNOWN_PARAMS as AM4_KNOWN_PARAMS } from '../../src/am4/index.js';
import {
  AXE3_EDITOR_BLOCK_METADATA,
  AXE3_EDITOR_SUPPLEMENTARY,
  AXE3_ENUM_OVERRIDES,
  PARAMS as AXE3_PARAMS,
  PARAM_BY_KEY as AXE3_PARAM_BY_KEY,
} from '../../src/gen3/axe-fx-iii/index.js';
import {
  FM9_EDITOR_TIER_B_JOINS,
  FM9_EDITOR_TIER_B_NAMES,
  FM9_ENUM_OVERRIDES,
  FM9_PARAMS,
  fm9EditorTierBJoin,
} from '../../src/gen3/fm9/index.js';
import {
  VP4_DEVICE_TRUE_ENUM_FALLBACKS,
  VP4_EDITOR_SUPPLEMENTARY,
  VP4_EDITOR_TYPE_TABLES,
  VP4_PARAMS,
  vp4EditorTypeTable,
} from '../../src/gen3/vp4/index.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CATALOG = join(ROOT, 'catalog');

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`[catalog/editor-supplementary] ${msg}`);
}

function eq<T>(actual: T, expected: T, msg: string): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`[catalog/editor-supplementary] ${msg}: got ${a}, want ${b}`);
}

const entries: ReadonlyArray<readonly [string, readonly EditorSupplementaryEntry[]]> = [
  ['axe-fx-iii', AXE3_EDITOR_SUPPLEMENTARY],
  ['am4', AM4_EDITOR_SUPPLEMENTARY],
  ['vp4', VP4_EDITOR_SUPPLEMENTARY],
];

const VP4_TABLES = VP4_EDITOR_TYPE_TABLES;

const cases: Array<() => void> = [];

// ── 1. The tier-C shape: no wire id, ever ────────────────────────────────────

cases.push(() => {
  for (const [device, list] of entries) {
    assert(list.length > 0, `${device}: empty supplementary container`);
    const ids = new Set<string>();
    for (const e of list) {
      assert(!('paramId' in e), `${device} ${e.editorId}: tier-C entry must not carry a paramId`);
      assert(e.wirePid === null, `${device} ${e.editorId}: wirePid must be null`);
      assert(e.evidenceClass === 'editor-derived', `${device} ${e.editorId}: evidenceClass`);
      assert(e.wire.state === 'unresolved', `${device} ${e.editorId}: wire must stay unresolved`);
      assert(e.wire.reason.length > 40, `${device} ${e.editorId}: unresolved wire must state why`);
      assert(e.editorId.length > 0 && e.label.length > 0 && e.family.length > 0, `${device}: empty id/label/family`);
      assert(e.source.length > 0, `${device} ${e.editorId}: missing source`);
      assert(e.note.length > 0, `${device} ${e.editorId}: missing note`);
      assert(!('displayMin' in e) && !('displayMax' in e) && !('scaling' in e), `${device} ${e.editorId}: no calibration fields`);
      assert(!ids.has(e.editorId), `${device}: duplicate editor id ${e.editorId}`);
      ids.add(e.editorId);
    }
  }
});

// ── 2. III: 36 items, family split + firmware/context gates ───────────────────

cases.push(() => {
  eq(AXE3_EDITOR_SUPPLEMENTARY.length, 36, 'III supplementary count');
  const byFamily = (f: string) => AXE3_EDITOR_SUPPLEMENTARY.filter((e) => e.family === f);
  eq(byFamily('NAMPLAYER').length, 27, 'III NAMPLAYER count');
  eq(byFamily('FILTER').length, 5, 'III FILTER Moog-ladder count');
  eq(byFamily('PITCH').length, 2, 'III PITCH formant count');
  eq(byFamily('PHASER').length, 1, 'III PHASER count');
  eq(byFamily('GLOBAL').length, 1, 'III GLOBAL count');
  assert(AXE3_EDITOR_SUPPLEMENTARY.every((e) => e.kind === 'param'), 'III entries are all controls');

  for (const e of byFamily('NAMPLAYER')) {
    eq(e.firmwareGate?.gtet, '33,0', `III ${e.editorId} NAM block gate`);
  }
  for (const e of byFamily('FILTER')) {
    eq(e.firmwareGate, undefined, `III ${e.editorId} has no version gate (page-keyed)`);
    eq(e.contextGate, { param: 'FILTER_TYPE', value: '18' }, `III ${e.editorId} page gate`);
  }
  eq(byFamily('PITCH')[0]!.firmwareGate?.gtet, '33,0', 'III PITCH formant gate');
  eq(byFamily('PHASER')[0]!.editorId, 'PHASER_LAMPRE', 'III phaser lamp drive id');
  eq(byFamily('PHASER')[0]!.firmwareGate?.gtet, '33,02', 'III PHASER lamp gate');
  eq(byFamily('GLOBAL')[0]!.editorId, 'GLOBAL_USB_GAIN', 'III output level id');
  eq(byFamily('GLOBAL')[0]!.firmwareGate?.gtet, '33,01', 'III GLOBAL USB gain gate');
  eq(byFamily('GLOBAL')[0]!.label, 'Digital Output Level', 'III output level label');

  // NAM block metadata stays editor-derived: 2 instances, no numeric effect id.
  eq(AXE3_EDITOR_BLOCK_METADATA.length, 1, 'III block metadata rows');
  const nam = AXE3_EDITOR_BLOCK_METADATA[0]!;
  eq(
    { familyKey: nam.familyKey, instances: nam.instances, effectId: nam.effectId, evidenceClass: nam.evidenceClass },
    { familyKey: 'NAMPLAYER', instances: 2, effectId: null, evidenceClass: 'editor-derived' },
    'III NAM block metadata',
  );
});

// ── 3. AM4: 18 items = 7 controls + 11 label refinements ─────────────────────

cases.push(() => {
  eq(AM4_EDITOR_SUPPLEMENTARY.length, 18, 'AM4 supplementary count');
  const controls = AM4_EDITOR_SUPPLEMENTARY.filter((e) => e.kind === 'param');
  const labels = AM4_EDITOR_SUPPLEMENTARY.filter((e) => e.kind === 'label-refinement');
  eq(controls.map((e) => e.editorId), [
    'CHORUS_BASS',
    'CHORUS_TREBLE',
    'CHORUS_DELAYRANGE',
    'GLOBAL_HOMEPAGE_STYLE',
    'GLOBAL_FS_1_2',
    'GLOBAL_FS_2_3',
    'GLOBAL_FS_3_4',
  ], 'AM4 control ids');
  eq(labels.map((e) => e.editorId), [
    'CHORUS_MODE',
    'CHORUS_LFOPHASE',
    'CHORUS_RATE2',
    'CHORUS_WIDTH',
    'COMP_ATTACK',
    'DISTORT_BYPASS',
    'CABINET_ZOOM',
    'CABINET_DYNACAB_TYPE1',
    'CABINET_DYNACAB_TYPE2',
    'CABINET_DYNACAB_MIC1',
    'CABINET_DYNACAB_MIC2',
  ], 'AM4 label-refinement ids');
  eq(labels.map((e) => e.label), [
    'Dimension Mode',
    'LFO Phase',
    'LFO 2 Rate',
    'Width',
    'Attack Time',
    'Amp Section',
    'ZOOM',
    'Cab',
    'Cab',
    'Mic',
    'Mic',
  ], 'AM4 refined captions');
  for (const id of ['GLOBAL_FS_1_2', 'GLOBAL_FS_2_3', 'GLOBAL_FS_3_4']) {
    eq(AM4_EDITOR_SUPPLEMENTARY.find((e) => e.editorId === id)?.firmwareGate?.gtet, '2,01', `AM4 ${id} gate`);
  }
  // The wire catalogue keeps its committed shape (908 rows, none added here).
  eq(Object.keys(AM4_KNOWN_PARAMS).length, 908, 'AM4 KNOWN_PARAMS size');
});

// ── 4. VP4: 1 control + 9 display-only type tables (152 rows, 149 valued) ────

cases.push(() => {
  eq(VP4_EDITOR_SUPPLEMENTARY.length, 1, 'VP4 supplementary count');
  eq(VP4_EDITOR_SUPPLEMENTARY[0]!.editorId, 'GLOBAL_HOMEPAGE_STYLE', 'VP4 supplementary id');
  eq(VP4_EDITOR_SUPPLEMENTARY[0]!.label, 'Home Page Style', 'VP4 supplementary label');

  eq(VP4_TABLES.length, 9, 'VP4 type-table count');
  eq(VP4_TABLES.map((t) => t.family), [
    'COMPRESSOR',
    'GRAPHIC EQ',
    'MULTIDELAY',
    'PLEXDELAY',
    'PITCH',
    'ENHANCER',
    'RESONATOR',
    'VOLUME/PAN',
    'OUTPUT',
  ], 'VP4 type-table families');
  let rows = 0;
  let valued = 0;
  for (const t of VP4_TABLES) {
    assert(!('paramId' in t), `VP4 ${t.family}: type table must not carry a paramId`);
    assert(t.wirePid === null, `VP4 ${t.family}: wirePid must be null`);
    assert(t.evidenceClass === 'editor-derived', `VP4 ${t.family}: evidenceClass`);
    eq(t.variants.length, t.editorRows, `VP4 ${t.family}: variants vs editorRows`);
    eq(t.variants.filter((v) => v.editorValue !== '').length, t.editorValuedRows, `VP4 ${t.family}: valued rows`);
    for (const v of t.variants) {
      eq(Object.keys(v).filter((k) => k !== 'firmwareGate').sort(), ['editorValue', 'label'], `VP4 ${t.family} variant keys`);
    }
    rows += t.editorRows;
    valued += t.editorValuedRows;
  }
  eq([rows, valued], [152, 149], 'VP4 editor type-table rows / valued rows');
  eq(vp4EditorTypeTable('PITCH')?.editorRows, 36, 'VP4 PITCH table lookup');
  eq(vp4EditorTypeTable('NOPE'), undefined, 'VP4 unknown table');
});

// ── 5. Tier C never leaks into a wire surface ────────────────────────────────

cases.push(() => {
  eq(AXE3_PARAMS.length, 2216, 'III PARAMS size');
  eq(Object.keys(AXE3_PARAM_BY_KEY).length, 2216, 'III PARAM_BY_KEY size');
  const iiiNames = new Set(AXE3_PARAMS.map((p) => p.name));
  for (const e of AXE3_EDITOR_SUPPLEMENTARY) {
    assert(!iiiNames.has(e.editorId), `III ${e.editorId} leaked into PARAMS`);
    assert(!(e.editorId in AXE3_PARAM_BY_KEY), `III ${e.editorId} leaked into PARAM_BY_KEY`);
  }
  // The III's own NAM family must not exist as a wire family either.
  assert(!iiiNames.has('NAMPLAYER_TYPE'), 'III NAMPLAYER must not be a wire param');
  eq([...new Set(AXE3_PARAMS.filter((p) => p.family === 'NAMPLAYER').map((p) => p.name))], [], 'III has no NAMPLAYER wire family');

  eq(VP4_PARAMS.length, 1267, 'VP4 PARAMS size');
  const vp4Names = new Set(VP4_PARAMS.map((p) => p.name));
  for (const e of VP4_EDITOR_SUPPLEMENTARY) {
    assert(!vp4Names.has(e.editorId), `VP4 ${e.editorId} leaked into VP4_PARAMS`);
  }
  // Cross-device note: the FM9 legitimately carries same-named tier-B rows
  // (e.g. CHORUS_BASS) — those are tier B and are checked in case 7, not here.
});

// ── 6. Enum vocabularies are untouched ───────────────────────────────────────

cases.push(() => {
  const listCount = (o: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>) => {
    let families = 0;
    let lists = 0;
    for (const v of Object.values(o)) {
      families += 1;
      lists += Object.keys(v).length;
    }
    return { families, lists };
  };
  eq(listCount(AXE3_ENUM_OVERRIDES), { families: 44, lists: 640 }, 'III enum override lists');
  eq(listCount(FM9_ENUM_OVERRIDES), { families: 39, lists: 564 }, 'FM9 enum override lists');
  // Device-true ordinals, not editor labels:
  eq((AXE3_ENUM_OVERRIDES as unknown as Record<string, Record<string, readonly string[]>>).FILTER?.['0']?.length, 18, 'III FILTER_TYPE ordinals');
  eq((FM9_ENUM_OVERRIDES as unknown as Record<string, Record<string, readonly string[]>>).FUZZ?.['43'], ['NORMAL', 'HIGH'], 'FM9 FUZZ 43 vocabulary');

  // VP4: the display-only type tables were NOT written into the wire vocabularies.
  eq(Object.keys(VP4_DEVICE_TRUE_ENUM_FALLBACKS), [
    'REVERB_TYPE',
    'CHORUS_TYPE',
    'FLANGER_TYPE',
    'COMP_TYPE',
    'FUZZ_TYPE',
    'DELAY_TYPE',
  ], 'VP4 device enum fallback keys');
  const fallbackSizes = Object.fromEntries(
    Object.entries(VP4_DEVICE_TRUE_ENUM_FALLBACKS).map(([k, v]) => [k, Object.keys(v as object).length]),
  );
  eq(fallbackSizes, { REVERB_TYPE: 21, CHORUS_TYPE: 27, FLANGER_TYPE: 33, COMP_TYPE: 19, FUZZ_TYPE: 85, DELAY_TYPE: 8 }, 'VP4 device enum fallback sizes');
  eq((VP4_DEVICE_TRUE_ENUM_FALLBACKS as unknown as Record<string, Record<string, string>>).DELAY_TYPE, {
    0: 'MONO',
    1: 'STEREO',
    2: 'PING-PONG',
    3: 'DUAL',
    4: 'REVERSE',
    5: 'SWEEP',
    6: 'TAPE',
    7: 'SURROUND',
  }, 'VP4 DELAY_TYPE vocabulary');
  const comp = VP4_TABLES.find((t) => t.family === 'COMPRESSOR')!;
  const compTypeLabels = new Set(Object.values((VP4_DEVICE_TRUE_ENUM_FALLBACKS as unknown as Record<string, Record<string, string>>).COMP_TYPE));
  assert(!compTypeLabels.has(comp.variants[0]!.label), `VP4 editor type label '${comp.variants[0]!.label}' must not enter COMP_TYPE`);
});

// ── 7. FM9 tier-B joins: catalog rows + provenance registry agree ────────────

cases.push(() => {
  eq(FM9_PARAMS.length, 2063, 'FM9 catalog size');
  eq(FM9_EDITOR_TIER_B_JOINS.length, 11, 'FM9 tier-B join count');
  eq(FM9_EDITOR_TIER_B_NAMES.length, 11, 'FM9 tier-B name count');

  const expected: ReadonlyArray<readonly [string, number, string]> = [
    ['CHORUS', 29, 'CHORUS_DELAYRANGE'],
    ['CHORUS', 30, 'CHORUS_BASS'],
    ['CHORUS', 31, 'CHORUS_TREBLE'],
    ['MIXER', 17, 'MIXER_DELAY1'],
    ['MIXER', 18, 'MIXER_DELAY2'],
    ['MIXER', 19, 'MIXER_DELAY3'],
    ['MIXER', 20, 'MIXER_DELAY4'],
    ['MIXER', 21, 'MIXER_DELAY5'],
    ['MIXER', 22, 'MIXER_DELAY6'],
    ['DELAY', 90, 'DELAY_DRYDIFFUSE'],
    ['FUZZ', 43, 'FUZZ_OVERSAMPLE'],
  ];
  eq(FM9_EDITOR_TIER_B_JOINS.map((j) => [j.family, j.paramId, j.name]), expected, 'FM9 tier-B address table');

  for (const j of FM9_EDITOR_TIER_B_JOINS) {
    const row = FM9_PARAMS.find((p) => p.family === j.family && p.paramId === j.paramId);
    assert(row !== undefined, `FM9 ${j.family}:${j.paramId} missing from FM9_PARAMS`);
    eq(
      { name: row!.name, displayLabel: row!.displayLabel, unit: row!.unit },
      { name: j.name, displayLabel: j.displayLabel, unit: j.unit },
      `FM9 tier-B row ${j.name} vs registry`,
    );
    eq(j.evidenceClass, 'device-cache-resolved', `${j.name} evidenceClass`);
    eq(j.hardwareVerified, false, `${j.name} hardwareVerified`);
    assert(j.cacheSlot.length > 0 && j.source.length > 0 && j.note.length > 0, `${j.name}: incomplete provenance`);
    eq(j.firmwareGate.gtet, '12,00', `${j.name} editor gate`);
    // Same-named AM4/III editor ids exist (e.g. CHORUS_BASS on the AM4): that is
    // per-device metadata, not a conflict. What must hold is that the FM9 join is
    // tier B — a resolved device-cache slot, never a tier-C supplementary entry.
    assert(j.evidenceClass === 'device-cache-resolved' && j.evidenceClass !== ('editor-derived' as string), `${j.name} is tier B`);
    eq(fm9EditorTierBJoin(j.name)?.paramId, j.paramId, `${j.name} registry lookup`);
  }

  // The cross-device address trap: FM9 90, never the III's 88.
  const dry = FM9_PARAMS.find((p) => p.name === 'DELAY_DRYDIFFUSE')!;
  eq(dry.paramId, 90, 'FM9 DELAY_DRYDIFFUSE slot');
  assert(dry.paramId !== 88, 'FM9 DELAY_DRYDIFFUSE must never reuse the III id 88');
  eq(FM9_PARAMS.find((p) => p.paramId === 88 && p.family === 'DELAY')?.name, 'DELAY_HOLDFDBK', 'FM9 DELAY 88 is Hold Feedback');
  eq(FM9_PARAMS.find((p) => p.name === 'FUZZ_OVERSAMPLE')?.unit, 'enum', 'FM9 FUZZ_OVERSAMPLE is an enum selector');
  eq(fm9EditorTierBJoin('DELAY_TIME'), undefined, 'non-joined name has no registry entry');
  // The III keeps its own, device-true FUZZ 43 (never copied from the FM9 join).
  eq(AXE3_PARAMS.find((p) => p.name === 'FUZZ_OVERSAMPLE')?.paramId, 43, 'III FUZZ_OVERSAMPLE stays device-true');
});

// ── 8. Committed catalog: the section matches the source ─────────────────────

interface CatalogFile {
  device: string;
  editor_supplementary?: EditorSupplementarySection;
  data: Record<string, unknown>;
}

function readCatalog(device: string): CatalogFile {
  return JSON.parse(readFileSync(join(CATALOG, `${device}.json`), 'utf8')) as CatalogFile;
}

const SOURCE_SECTIONS: Readonly<Record<string, readonly EditorSupplementaryEntry[]>> = {
  'axe-fx-iii': AXE3_EDITOR_SUPPLEMENTARY,
  am4: AM4_EDITOR_SUPPLEMENTARY,
  vp4: VP4_EDITOR_SUPPLEMENTARY,
};

cases.push(() => {
  for (const [device, source] of Object.entries(SOURCE_SECTIONS)) {
    const cat = readCatalog(device);
    const section = cat.editor_supplementary;
    assert(section !== undefined, `${device}.json: editor_supplementary missing`);
    eq(section!.schema, EDITOR_SUPPLEMENTARY_SCHEMA, `${device}.json: schema tag`);
    eq(section!.evidence_class, 'editor-derived', `${device}.json: evidence class`);
    eq(section!.wire_ids, 'none', `${device}.json: wire id marker`);
    eq(section!.note, EDITOR_SUPPLEMENTARY_CONSUMER_NOTE, `${device}.json: consumer note`);
    eq(section!.controls, JSON.parse(JSON.stringify(source)), `${device}.json: controls must mirror the source`);
    for (const c of section!.controls) {
      assert(!('paramId' in c), `${device}.json: a control carries a paramId`);
      assert(c.wirePid === null, `${device}.json: a control carries a wirePid`);
      assert(!('displayMin' in c) && !('displayMax' in c) && !('scaling' in c), `${device}.json: a control carries calibration`);
    }
    // The section is not a wire surface: the device's own params table keeps its committed size.
    const paramsKey = device === 'am4' ? 'KNOWN_PARAMS' : device === 'vp4' ? 'VP4_PARAMS' : 'PARAMS';
    const params = cat.data[paramsKey] as readonly unknown[] | Record<string, unknown> | undefined;
    assert(params !== undefined, `${device}.json: ${paramsKey} missing`);
    const size = Array.isArray(params) ? params.length : Object.keys(params!).length;
    const expectedSize = device === 'axe-fx-iii' ? 2216 : device === 'vp4' ? 1267 : 908;
    eq(size, expectedSize, `${device}.json: ${paramsKey} size`);
  }

  eq(readCatalog('vp4').editor_supplementary!.type_tables?.length, 9, 'vp4.json type tables');
  eq(
    readCatalog('vp4').editor_supplementary!.type_tables,
    JSON.parse(JSON.stringify(VP4_TABLES)),
    'vp4.json type tables mirror the source',
  );

  // Devices with no tier-C data must not grow the key.
  for (const device of ['fm3', 'fm9', 'axe-fx-ii', 'axe-fx-gen1']) {
    assert(readCatalog(device).editor_supplementary === undefined, `${device}.json must not carry editor_supplementary`);
  }
});

// ── 9. Index counts + schema doc ─────────────────────────────────────────────

cases.push(() => {
  const index = JSON.parse(readFileSync(join(CATALOG, 'index.json'), 'utf8')) as {
    editor_supplementary_schema: string;
    devices: Array<{ device: string; editor_supplementary: { controls: number; type_tables: number } }>;
  };
  eq(index.editor_supplementary_schema, EDITOR_SUPPLEMENTARY_SCHEMA, 'index schema tag');
  const summary = Object.fromEntries(index.devices.map((d) => [d.device, d.editor_supplementary]));
  eq(summary['axe-fx-iii'], { controls: 36, type_tables: 0 }, 'index III summary');
  eq(summary['am4'], { controls: 18, type_tables: 0 }, 'index AM4 summary');
  eq(summary['vp4'], { controls: 1, type_tables: 9 }, 'index VP4 summary');
  eq(summary['fm9'], { controls: 0, type_tables: 0 }, 'index FM9 summary');

  const doc = readFileSync(join(ROOT, 'docs', 'CATALOG-SCHEMA.md'), 'utf8');
  assert(doc.includes('editor_supplementary'), 'CATALOG-SCHEMA.md must document editor_supplementary');
  assert(doc.includes('fractal-editor-supplementary/1'), 'CATALOG-SCHEMA.md must name the section schema');
  assert(doc.includes('device-cache-resolved'), 'CATALOG-SCHEMA.md must name the FM9 tier-B provenance tag');
});

/** 9 cases over 3 devices (55 tier-C entries, 11 tier-B joins, 9 type tables). */
export const EDITOR_SUPPLEMENTARY_CASE_COUNT = cases.length;

export function runEditorSupplementaryTests(): void {
  for (const c of cases) c();
}
