/**
 * `recordFromRow`: the inverse of the section voter's row derivation (`rangeRowOf`).
 *
 * The invariant is `rangeRowOf(recordFromRow(row, { labels })) ≡ row` for every row `rangeRowOf` can
 * produce, with ONE field outside it: the catalog's `defaultRaw` (a cache record has no default slot, so
 * `rangeRowOf` never emits it). The suite proves it over every row of the committed FM3, FM9 and Axe-Fx III
 * catalogs and every real decoded record of the committed FM3 walk fixture, and accounts for the exceptions:
 *   - an ENUM row that carries a measured taper (none on the FM3, some on the FM9 and the Axe-Fx III): the
 *     catalog holds a taper the voter derives only for float records (the sweep ran while the param read as a
 *     float); the derived row equals the catalog row without `taper` / `taperPoints`.
 * Every row is counted once (`exact + exception = rows`); no other row is an exception. Unit cases pin the
 * pieces (knob rule, units, tapers, scale 0, labels).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isKnobRecord, rangeRowOf, recordFromRow } from '../../src/cache/index.js';
import type { CatalogRangeRow } from '../../src/cache/index.js';
import type { CacheRecord, CacheWalk, RangeDef } from '../../src/cache/types.js';
import { AXE3_ENUM_OVERRIDES, AXE3_RANGES } from '../../src/gen3/axe-fx-iii/index.js';
import { FM3_ENUM_OVERRIDES, FM3_RANGES } from '../../src/gen3/fm3/index.js';
import { FM9_ENUM_OVERRIDES, FM9_RANGES } from '../../src/gen3/fm9/index.js';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

export const RECORD_FROM_ROW_CASE_COUNT = 7;

type Rows = Readonly<Record<string, Readonly<Record<number, CatalogRangeRow>>>>;
type Labels = Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;

/** The catalog tables of the three gen-3 models. */
const CATALOGS: { name: string; ranges: Rows; labels: Labels }[] = [
  { name: 'FM3', ranges: FM3_RANGES, labels: FM3_ENUM_OVERRIDES },
  { name: 'FM9', ranges: FM9_RANGES, labels: FM9_ENUM_OVERRIDES },
  { name: 'Axe-Fx III', ranges: AXE3_RANGES, labels: AXE3_ENUM_OVERRIDES },
];

/** Stable text of a row: keys sorted, `undefined` dropped, optional fields removed. */
function canon(row: object, drop: readonly string[] = []): string {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(row).sort()) {
    const v = (row as Record<string, unknown>)[k];
    if (v !== undefined && !drop.includes(k)) out[k] = v;
  }
  return JSON.stringify(out);
}

export function runRecordFromRow(): void {
  const fail = (msg: string): never => {
    throw new Error(`[cache/record-from-row] ${msg}`);
  };

  // ---- Case 1: every catalog row of every model ------------------------------------------------
  let exceptionRows = 0;
  for (const { name, ranges, labels } of CATALOGS) {
    const rows = Object.values(ranges).reduce((n, fam) => n + Object.keys(fam).length, 0);
    let seen = 0;
    let exact = 0;
    let exceptions = 0;
    let withLabels = 0;
    for (const [family, fam] of Object.entries(ranges)) {
      for (const [pidText, row] of Object.entries(fam)) {
        const pid = Number(pidText);
        const list = labels[family]?.[pidText];
        const rec = recordFromRow(row, { id: pid, section: 7, ...(row.kind === 'enum' && list ? { labels: list } : {}) });
        const back = rangeRowOf(rec);
        seen += 1;
        const at = `${name} ${family}.${pid}`;
        if (rec.id !== pid || rec.section !== 7 || rec.offset !== 0) fail(`${at}: id / section / offset not carried`);
        const isEnumTaper = row.kind === 'enum' && row.taper !== undefined;
        if (isEnumTaper) {
          exceptions += 1;
          if (canon(back.row) !== canon(row, ['defaultRaw', 'taper', 'taperPoints'])) {
            fail(`${at}: an enum row with a taper must derive the row without it:\n  ${canon(back.row)}\n  ${canon(row)}`);
          }
        } else if (canon(back.row) !== canon(row, ['defaultRaw'])) {
          fail(`${at}: rangeRowOf(recordFromRow(row)) differs from the row:\n  ${canon(back.row)}\n  ${canon(row)}`);
        } else exact += 1;
        if (row.kind === 'enum' && list) {
          withLabels += 1;
          if (JSON.stringify(back.labels) !== JSON.stringify(list)) fail(`${at}: labels differ`);
        } else if (back.labels !== undefined && row.kind !== 'enum') fail(`${at}: a float row derived labels`);
      }
    }
    // conservation: every row is checked once and is either exact or an accounted exception
    if (seen !== rows) fail(`${name}: ${seen} rows checked of ${rows}`);
    if (exact + exceptions !== rows) fail(`${name}: ${exact} exact + ${exceptions} exceptions != ${rows} rows`);
    if (withLabels === 0) fail(`${name}: no enum row with labels was checked`);
    exceptionRows += exceptions;
    console.log(`  cache/record-from-row: ${name} — ${seen} catalog rows round-trip through recordFromRow / rangeRowOf (${exceptions} enum-with-taper exceptions, ${withLabels} label lists)`);
  }

  // ---- Case 2: real decoded records (the committed FM3 walk) round-trip row -> record -> row ---------
  {
    const walk = JSON.parse(readFileSync(join(FIXTURES, 'fm3-12p0.walk.json'), 'utf8')) as CacheWalk;
    let n = 0;
    for (const r of walk.records) {
      if (r.id >= 0xff00) continue;
      const first = rangeRowOf(r);
      const again = rangeRowOf(recordFromRow(first.row, { id: r.id, section: r.section, ...(first.labels ? { labels: first.labels } : {}) }));
      if (canon(first.row) !== canon(again.row)) fail(`walk record ${r.section}:${r.id}: row -> record -> row is not stable:\n  ${canon(first.row)}\n  ${canon(again.row)}`);
      if (JSON.stringify(first.labels) !== JSON.stringify(again.labels)) fail(`walk record ${r.section}:${r.id}: labels not stable`);
      n += 1;
    }
    const ordinary = walk.records.filter((r) => r.id < 0xff00).length;
    if (n !== ordinary || n === 0) fail(`${n} walk records checked of ${ordinary} ordinary ones`);
    console.log(`  cache/record-from-row: ${n} real decoded FM3 records are a fixed point of row -> record -> row`);
  }

  // ---- Case 3: the pieces ---------------------------------------------------------------------
  {
    const flt: RangeDef = { kind: 'float', displayMin: -12, displayMax: 12, scale: 1, step: 0.025, typecode: 0x32 };
    const rec = recordFromRow(flt, { id: 9, section: 3 });
    if (rec.kind !== 'float' || rec.min !== -12 || rec.max !== 12 || rec.def !== 1 || rec.tc !== 0x32 || rec.id !== 9 || rec.section !== 3) fail(`plain float: ${JSON.stringify(rec)}`);
    if (rec.step !== Math.fround(0.025)) fail('step is the f32 a decoded record holds');
    // the display multiplier is divided back out
    const pct = recordFromRow({ kind: 'float', displayMin: 0, displayMax: 100, scale: 100, step: 0.001, typecode: 0x31 });
    if (pct.min !== 0 || pct.max !== 1 || pct.def !== 100) fail(`display multiplier: ${JSON.stringify(pct)}`);
    // scale 0 shows the value as it is
    const raw = recordFromRow({ kind: 'float', displayMin: 3, displayMax: 30, scale: 0, step: 0, typecode: 0xc42 });
    if (raw.min !== 3 || raw.max !== 30 || raw.def !== 0) fail(`scale 0: ${JSON.stringify(raw)}`);
    // an enum: count and labels travel, ordinals go back through the multiplier
    const en = recordFromRow({ kind: 'enum', displayMin: 0, displayMax: 10, scale: 2, step: 0, typecode: 0x10, enumCount: 6 }, { labels: ['A', 'B', 'C', 'D', 'E', 'F'] });
    if (en.kind !== 'enum' || en.count !== 6 || en.values.join('') !== 'ABCDEF' || en.min !== 0 || en.max !== 5 || en.def !== 2) fail(`enum: ${JSON.stringify(en)}`);
    const first = recordFromRow({ kind: 'enum', displayMin: 1, displayMax: 3, scale: 1, step: 0, typecode: 0x10, enumCount: 3 }, { labels: ['X', 'Y', 'Z'] });
    if (first.kind !== 'enum' || first.min !== 1 || first.max !== 3) fail('an enum whose ordinals start at 1');
    // an enum without labels keeps its count and has no values
    const bare = recordFromRow({ kind: 'enum', displayMin: 0, displayMax: 1, scale: 1, step: 0, typecode: 0x10, enumCount: 2 });
    if (bare.kind !== 'enum' || bare.count !== 2 || bare.values.length !== 0) fail('an enum without labels');
    // an unused slot is the all-zero float record
    const unused = recordFromRow({ kind: 'float', displayMin: 0, displayMax: 0, scale: 0, step: 0, typecode: 0 });
    if (unused.kind !== 'float' || [unused.tc, unused.min, unused.max, unused.def, unused.step].some((x) => x !== 0)) fail('unused slot');
    if (canon(rangeRowOf(unused).row) !== canon({ kind: 'float', displayMin: 0, displayMax: 0, scale: 0, step: 0, typecode: 0 })) fail('unused slot derives the unused row');
    // the record is a fresh object each time
    if (recordFromRow(flt) === recordFromRow(flt)) fail('records are not shared');
    console.log('  cache/record-from-row: float, multiplier, scale 0, enum (count, labels, ordinals from 1), unused slot');
  }

  // ---- Case 4: typecode-0x52 knob rows ------------------------------------------------------------
  {
    const knob: RangeDef = { kind: 'float', displayMin: 0, displayMax: 10, scale: 10, step: 0.001, typecode: 0x52, taper: 'linear' };
    const rec = recordFromRow(knob);
    if (rec.kind !== 'float' || rec.min !== 0 || rec.max !== 1 || rec.def !== 10 || rec.taper !== undefined) fail(`knob record: ${JSON.stringify(rec)}`);
    if (!isKnobRecord(rec)) fail('the knob record is a knob record');
    if (canon(rangeRowOf(rec).row) !== canon(knob)) fail('knob row round-trips');
    const knob0 = recordFromRow({ ...knob, scale: 0 });
    if (knob0.kind !== 'float' || knob0.max !== 10) fail('a knob at scale 0 spans 0..10');
    // a knob row with a unit or a measured non-linear taper is not derived by the rule: bounds and taper are real
    const unitKnob: RangeDef = { kind: 'float', displayMin: 20, displayMax: 2000, scale: 1, step: 0, typecode: 0x52, unit: 'Hz' };
    const logKnob: RangeDef = { kind: 'float', displayMin: 1, displayMax: 8, scale: 1, step: 0, typecode: 0x52, taper: 'log' };
    for (const row of [unitKnob, logKnob]) {
      const r = recordFromRow(row);
      if (isKnobRecord(r)) fail(`${canon(row)} is not a knob record`);
      if (canon(rangeRowOf(r).row) !== canon(row)) fail(`${canon(row)} round-trips with its own bounds`);
    }
    // isKnobRecord on the pieces
    const base = { kind: 'float', tc: 0x52 };
    const checks: [string, boolean, boolean][] = [
      ['no unit, no taper', isKnobRecord(base), true],
      ['a measured linear taper', isKnobRecord({ ...base, taper: { shape: 'linear', err: 0, reliable: true, points: [] } }), true],
      ['an unreliable non-linear taper', isKnobRecord({ ...base, taper: { shape: 'log', err: 1, reliable: false, points: [] } }), true],
      ['a reliable log taper', isKnobRecord({ ...base, taper: { shape: 'log', err: 0, reliable: true, points: [] } }), false],
      ['a unit', isKnobRecord({ ...base, unit: 'dB' }), false],
      ['another typecode', isKnobRecord({ kind: 'float', tc: 0x32 }), false],
      ['an enum', isKnobRecord({ kind: 'enum', tc: 0x52 }), false],
    ];
    for (const [what, got, want] of checks) if (got !== want) fail(`isKnobRecord(${what}) = ${got}`);
    console.log('  cache/record-from-row: typecode-0x52 knob rule (0..10 linear, own bounds with a unit or a log taper) and isKnobRecord');
  }

  // ---- Case 5: units and tapers ---------------------------------------------------------------------
  {
    const unit: RangeDef = { kind: 'float', displayMin: 20, displayMax: 20000, scale: 1, step: 0, typecode: 0x240, unit: 'Hz' };
    const r1 = recordFromRow(unit);
    if (r1.unit !== 'Hz' || canon(rangeRowOf(r1).row) !== canon(unit)) fail('a unit is kept');
    const enumUnit = recordFromRow({ kind: 'enum', displayMin: 0, displayMax: 3, scale: 1, step: 0, typecode: 0x10, enumCount: 4, unit: 'dB/OCT' }, { labels: ['6', '12', '18', '24'] });
    if (enumUnit.unit !== 'dB/OCT') fail('an enum keeps its unit');
    for (const taper of ['linear', 'log'] as const) {
      const row: RangeDef = { kind: 'float', displayMin: 0, displayMax: 5, scale: 1, step: 0.01, typecode: 0x31, taper };
      const r = recordFromRow(row);
      if (r.kind !== 'float' || r.taper?.shape !== taper || !r.taper.reliable) fail(`${taper} taper is a reliable measured fit`);
      if (canon(rangeRowOf(r).row) !== canon(row)) fail(`${taper} taper round-trips`);
    }
    const points: ReadonlyArray<readonly [number, number]> = [[0, 1], [0.5, 4], [1, 9]];
    const custom: RangeDef = { kind: 'float', displayMin: 1, displayMax: 9, scale: 1, step: 0, typecode: 0x31, taper: 'custom', taperPoints: points };
    const rc = recordFromRow(custom);
    if (rc.kind !== 'float' || rc.taper?.shape !== 'custom' || rc.taper.points.length !== 3) fail('custom taper points');
    if (canon(rangeRowOf(rc).row) !== canon(custom)) fail('custom taper round-trips with its points');
    if (rc.taper !== undefined && (rc.taper.points as unknown) === points) fail('taper points are copied');
    // a 'flat' taper is never derived (a flat sweep is unreliable): it comes back without a taper
    const flat: RangeDef = { kind: 'float', displayMin: 0, displayMax: 1, scale: 1, step: 0, typecode: 0x31, taper: 'flat' };
    if (rangeRowOf(recordFromRow(flat)).row.taper !== undefined) fail("'flat' is not derived");
    // a typecode-0x52 row without its linear taper cannot come from rangeRowOf: the rule adds it
    const noTaper: RangeDef = { kind: 'float', displayMin: 0, displayMax: 10, scale: 10, step: 0.001, typecode: 0x52 };
    if (rangeRowOf(recordFromRow(noTaper)).row.taper !== 'linear') fail('the knob rule adds its linear taper');
    console.log('  cache/record-from-row: unit (float and enum), linear / log / custom taper, flat and bare-knob rows (not derivable) stay nearest');
  }

  // ---- Case 6: the record shape the walk and the cache grammar expect ------------------------------
  {
    const rec: CacheRecord = recordFromRow({ kind: 'float', displayMin: 0, displayMax: 1, scale: 1, step: 0, typecode: 0x31 }, { id: 4, section: 12 });
    if (rec.kind !== 'float' || rec.t1 !== 0 || rec.t2 !== 0 || rec.placeholder !== undefined) fail('float record fields');
    const en = recordFromRow({ kind: 'enum', displayMin: 0, displayMax: 1, scale: 1, step: 0, typecode: 0x10, enumCount: 2 }, { labels: ['A', 'B'] });
    if (en.kind !== 'enum' || en.x !== 0 || en.nameSpans !== undefined || en.wireIds !== undefined) fail('enum record fields');
    // an enum row without a count takes the label count
    const noCount = recordFromRow({ kind: 'enum', displayMin: 0, displayMax: 1, scale: 1, step: 0, typecode: 0x10 }, { labels: ['A', 'B'] });
    if (noCount.kind !== 'enum' || noCount.count !== 2) fail('count from labels');
    // labels are copied
    const list = ['A', 'B'];
    const copied = recordFromRow({ kind: 'enum', displayMin: 0, displayMax: 1, scale: 1, step: 0, typecode: 0x10, enumCount: 2 }, { labels: list });
    if (copied.kind === 'enum' && (copied.values as unknown) === list) fail('labels are copied');
    // rangeRowOf reads a raw record (no byte position) the same as a walker record
    const { offset: _offset, ...rawRecord } = recordFromRow({ kind: 'float', displayMin: -3, displayMax: 3, scale: 1, step: 0.1, typecode: 0x31 }, { id: 2 });
    if (canon(rangeRowOf(rawRecord).row) !== canon({ kind: 'float', displayMin: -3, displayMax: 3, scale: 1, step: 0.1, typecode: 0x31 })) fail('rangeRowOf of a raw record');
    console.log('  cache/record-from-row: record fields (t1/t2/x), count from labels, labels copied, rangeRowOf takes a raw record');
  }

  // ---- Case 7: the exception set is exactly the enum rows with a taper ------------------------------
  {
    // an independent recount: the enum rows that carry a taper are exactly the rows case 1 set aside
    let rows = 0;
    for (const { ranges } of CATALOGS) {
      for (const fam of Object.values(ranges)) {
        for (const row of Object.values(fam)) {
          if (row.taper !== undefined && row.kind === 'enum') rows += 1;
        }
      }
    }
    if (rows !== exceptionRows) fail(`${rows} enum rows with a taper, but case 1 set aside ${exceptionRows}`);
    console.log(`  cache/record-from-row: the ${rows} enum-with-taper rows are the only exceptions of the round trip (recounted independently)`);
  }
}
