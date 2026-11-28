/**
 * Section→family assignment / device-cache build.
 *
 * Pure, browser-safe port of the offline generator's `build_device` +
 * `assign_sections` path: given the records of a decoded Fractal editor
 * `effectDefinitions_*.cache` and a device param catalog, it recovers which
 * cache section belongs to which effect family and derives the device-true
 * enum label lists, display ranges, section metadata, model rosters and
 * cab/IR banks.
 *
 * Assignment technique (no personal identity, no private-doc paths):
 *   - Seed a handful of families to their cache section by hardware/evidence
 *     anchors (`HW_SEEDS`); those must also win their own vote.
 *   - Vote every remaining family against every candidate section by
 *     kind agreement (catalog-enum vs cache-enum) plus float display-range
 *     agreement, ignoring all-zero placeholder wire slots.
 *   - Group byte-identical sections as block instances (Input 1..N, Output
 *     1..N) via a per-record signature.
 *   - Guard against degenerate (all-placeholder) sections and large
 *     enum-free lookup tables so they never steal a family.
 *
 * No `node:*`, no `Buffer` — reads only plain decoded records. The generator
 * that emits the shipped `*.generated.ts` data files lives outside this
 * package; this module is the reusable, testable heart of the future
 * `cache:check` gate.
 */
import type {
  BuiltCacheData,
  CacheRecord,
  DeviceParam,
  FloatTaper,
  RangeDef,
  RangeSectionMeta,
  TypeModel,
} from './types.js';
import type { RawRecord } from './profileDoc.js';

// ---------------------------------------------------------------------------
// Float cleanup (port of the offline float helpers)
// ---------------------------------------------------------------------------

/** Shortest decimal that is bit-identical as an f32 (JS `Math.fround`). */
function f32clean(v: number): number {
  if (v === 0 || !Number.isFinite(v)) return v === 0 ? 0 : v;
  for (let p = 1; p <= 9; p++) {
    const c = Number(v.toPrecision(p));
    if (Math.fround(c) === Math.fround(v)) return c;
  }
  return v;
}

/** Shortest decimal within a relative 1e-6 of the target (display snapping). */
function snapShort(d: number): number {
  if (d === 0 || !Number.isFinite(d)) return d;
  for (let p = 1; p <= 9; p++) {
    const c = Number(d.toPrecision(p));
    if (Math.abs(c - d) <= 1e-6 * Math.max(1, Math.abs(c), Math.abs(d))) return c;
  }
  return d;
}

/** Display value = raw * scale (scale 0 -> pass raw through). */
function displayOf(raw: number, scale: number): number {
  if (scale === 0) return f32clean(raw);
  return snapShort(f32clean(raw) * f32clean(scale));
}

/**
 * Typecode 0x52 marks a dimensionless knob parameter. The device displays it on a
 * LINEAR 0..10 scale whatever the definition's own min/max are (0.05..50, 0.5..500,
 * 20..2000, ...): those bound the stored value, they are not the display range. A
 * float record with this typecode therefore derives display bounds 0..10 and a linear
 * taper instead of `(min, max) * scale` (and no unit: a knob has none to show). The
 * shipped catalogs carry the same rule, so a freshly built profile agrees with them.
 *
 * Observation beats the premise: if the walk read a unit off the device or measured a
 * non-linear taper, the row is not a dimensionless linear knob after all and the rule is
 * skipped for it entirely. A sweep that carries no information (flat / too few samples /
 * unreliable) does not count as an observation.
 */
export const KNOB_TYPECODE = 0x52;
export const KNOB_DISPLAY_MIN = 0;
export const KNOB_DISPLAY_MAX = 10;

type MeasuredTaper = FloatTaper & { shape: 'linear' | 'log' | 'custom' };

/** The reliable fit of a full-mode taper sweep; 'flat' / 'unknown' / unreliable carry none. */
function measuredTaper(r: { kind: string; taper?: FloatTaper }): MeasuredTaper | undefined {
  if (r.kind !== 'float' || !r.taper || !r.taper.reliable) return undefined;
  const { shape } = r.taper;
  return shape === 'linear' || shape === 'log' || shape === 'custom' ? (r.taper as MeasuredTaper) : undefined;
}

/**
 * A float record the typecode-0x52 knob rule applies to (see `KNOB_TYPECODE`): no unit read off the device and
 * no measured taper that is not linear. `rangeRowOf` derives a linear 0..10 display for exactly these.
 */
export function isKnobRecord(r: { kind: string; tc: number; unit?: string; taper?: FloatTaper }): boolean {
  if (r.kind !== 'float' || r.tc !== KNOB_TYPECODE || r.unit) return false;
  const measured = measuredTaper(r);
  return measured === undefined || measured.shape === 'linear';
}

/** Relative-tolerance float compare (default 2%), or absolute < 1e-6. */
function close(a: number, b: number, tol = 0.02): boolean {
  if (a === b) return true;
  const d = Math.abs(a - b);
  return d <= tol * Math.max(1e-9, Math.abs(a), Math.abs(b)) || d < 1e-6;
}

// ---------------------------------------------------------------------------
// Label hygiene
// ---------------------------------------------------------------------------

const CAT_PREFIX = /^([A-Za-z0-9 /+&-]+): (.+)$/;

/**
 * Strip a uniform '<Category>: ' prefix (editor grouping metadata — e.g.
 * 'Spring: Medium Spring' -> 'Medium Spring') when EVERY label carries one;
 * otherwise keep labels verbatim (genuine trailing spaces are vocabulary).
 */
function cleanLabels(labels: readonly string[]): string[] {
  const ms = labels.map((l) => CAT_PREFIX.exec(l));
  if (labels.length > 3 && ms.every((m) => m !== null)) {
    return ms.map((m) => (m as RegExpExecArray)[2]);
  }
  return [...labels];
}

// ---------------------------------------------------------------------------
// Section machinery
// ---------------------------------------------------------------------------

type Sec = Map<number, CacheRecord>; // paramId -> record (ordinary ids only)

function isPlaceholder(r: CacheRecord): boolean {
  return r.kind === 'float' && r.min === 0 && r.max === 0 && r.def === 0;
}

/**
 * A section is a parameter TABLE (rather than a sparse id space of system data) when its records
 * fill at least a quarter of their id span. Effect tables are dense — the sparsest, CABINET, still
 * fills ~60% — while the sparse system sections (GLOBAL / PRESET style) fill under 5%.
 */
const TABLE_SPAN_FACTOR = 4;

function isTableShaped(sec: Sec): boolean {
  let maxId = -1;
  for (const id of sec.keys()) if (id > maxId) maxId = id;
  return sec.size > 0 && maxId + 1 <= TABLE_SPAN_FACTOR * sec.size;
}

function informativeSize(sec: Sec): number {
  let n = 0;
  for (const r of sec.values()) if (!isPlaceholder(r)) n += 1;
  return n;
}

function isEnumFreeTable(sec: Sec): boolean {
  if (sec.size < 100) return false;
  for (const r of sec.values()) if (r.kind === 'enum') return false;
  return true;
}

function sectionSignature(sec: Sec): string {
  const parts: string[] = [];
  for (const i of [...sec.keys()].sort((a, b) => a - b)) {
    const r = sec.get(i)!;
    let base = `${i}|${r.kind}|${r.tc}|${r.min}|${r.max}|${r.def}|${r.step}`;
    if (r.kind === 'enum') base += `|${r.count}|${r.values.join('')}`;
    parts.push(base);
  }
  return parts.join('');
}

// Cab-IR bank table records (CABINET section, special ids). 0xfff0/1 = Factory
// 1/2, 0xfff2 = Legacy — FIRMWARE content, shippable. 0xfff3+ are USER /
// SCRATCHPAD banks (the donor unit's own IR library) — deliberately excluded.
const CAB_BANK_IDS: Record<number, string> = {
  0xfff0: 'FACTORY 1',
  0xfff1: 'FACTORY 2',
  0xfff2: 'LEGACY',
};

/** Hardware/evidence section anchors shared by the gen-3 family (FM3/FM9/III). */
export const HW_SEEDS: Record<string, number> = {
  DISTORT: 10,
  CABINET: 11,
  REVERB: 12,
  DELAY: 13,
  FUZZ: 25,
};

// ---------------------------------------------------------------------------
// Assignment
// ---------------------------------------------------------------------------

interface Assignment {
  familyToTag: Map<string, number>;
  groupOf: Map<number, number[]>;
  degenerate: number[];
  tableTags: number[];
  unmappedFamilies: string[];
  unmappedTags: number[];
}

function paramsByFamily(params: readonly DeviceParam[]): Map<string, DeviceParam[]> {
  const out = new Map<string, DeviceParam[]>();
  for (const p of params) {
    let list = out.get(p.family);
    if (!list) {
      list = [];
      out.set(p.family, list);
    }
    list.push(p);
  }
  return out;
}

/**
 * Split a byte-identical section group (ascending tags) by owner for a restricted vote: the tags
 * that the same families may take (`ownerKey`) form one group. A tag no family may take (key '')
 * joins the group of the nearest lower tag a family may take when `follow` is set (a copy of a known
 * table, e.g. the modifier slots after the modifier block), else the group of the other such tags.
 * So a family never loses its own section to an identical lower one it may not take.
 */
function splitByOwner(group: readonly number[], ownerKey: (tag: number) => string, follow: boolean): number[][] {
  const byKey = new Map<string, number[]>();
  let lastOwned: string | null = null;
  for (const t of group) {
    let key = ownerKey(t);
    if (key !== '') lastOwned = key;
    else if (follow && lastOwned !== null) key = lastOwned;
    let g = byKey.get(key);
    if (!g) byKey.set(key, (g = []));
    g.push(t);
  }
  return [...byKey.values()];
}

function assignSections(
  bySec: Map<number, Sec>,
  famParams: Map<string, DeviceParam[]>,
  seeds: Record<string, number>,
  assertSeeds?: Set<string>,
  allowFamily?: (family: string, tag: number) => boolean,
  unownedTwinsFollow = false,
): Assignment {
  const allTags = [...bySec.keys()].sort((a, b) => a - b);
  const fams = [...famParams.keys()];

  const degenerate = allTags.filter((t) => informativeSize(bySec.get(t)!) === 0);
  const degenSet = new Set(degenerate);
  const tableTags = allTags.filter(
    (t) => !degenSet.has(t) && isEnumFreeTable(bySec.get(t)!),
  );
  const tableSet = new Set(tableTags);

  // Group byte-identical sections (block instances).
  const groupsBySig = new Map<string, number[]>();
  for (const t of allTags) {
    if (degenSet.has(t) || tableSet.has(t)) continue;
    const sig = sectionSignature(bySec.get(t)!);
    let g = groupsBySig.get(sig);
    if (!g) {
      g = [];
      groupsBySig.set(sig, g);
    }
    g.push(t);
  }
  let groups = [...groupsBySig.values()];
  if (allowFamily) {
    // A restricted vote checks the group's first tag only, so first split every group by owner:
    // identical tables of different owners (or an owner's table and an identical one nobody may
    // take) are separate candidates. Without a restriction nothing changes (`buildCache` parity).
    const keys = new Map<number, string>();
    const ownerKey = (t: number): string => {
      let k = keys.get(t);
      if (k === undefined) keys.set(t, (k = fams.filter((f) => allowFamily(f, t)).join('\u0000')));
      return k;
    };
    groups = groups.flatMap((g) => splitByOwner(g, ownerKey, unownedTwinsFollow)).sort((a, b) => a[0]! - b[0]!);
  }
  const groupOf = new Map<number, number[]>();
  for (const g of groups) for (const t of g) groupOf.set(t, g);
  const reps = groups.map((g) => g[0]);
  const repOf = (t: number): number => (groupOf.get(t) ?? [t])[0];

  const score = (fam: string, sec: Sec): number => {
    let s = 0;
    for (const p of famParams.get(fam) ?? []) {
      const r = sec.get(p.paramId);
      if (!r || isPlaceholder(r)) continue;
      const catalogEnum = p.unit === 'enum';
      if (catalogEnum !== (r.kind === 'enum')) {
        s -= 1;
        continue;
      }
      s += 1;
      if (
        r.kind === 'float' &&
        p.displayMin !== undefined &&
        p.displayMax !== undefined &&
        close(displayOf(r.min, r.def), p.displayMin) &&
        close(displayOf(r.max, r.def), p.displayMax)
      ) {
        s += 2;
      }
    }
    return s;
  };

  const pairScores: Array<[string, number, number]> = [];
  for (const fam of fams) {
    for (const t of reps) {
      // A restricted vote (profile documents): the family never takes this section group.
      if (allowFamily && !allowFamily(fam, t)) continue;
      const sc = score(fam, bySec.get(t)!);
      if (sc > 0) pairScores.push([fam, t, sc]);
    }
  }

  /** The section-group rep this family's vote most prefers (undefined if it scores nothing). */
  const topRepOf = (fam: string): number | undefined => {
    let best: [number, number] | undefined;
    for (const p of pairScores) {
      if (p[0] !== fam) continue;
      if (!best || p[2] > best[1]) best = [p[1], p[2]];
    }
    return best ? repOf(best[0]) : undefined;
  };

  // Seed coherence: does each *asserted* seed's cache-tag anchor also win that
  // family's own vote? In the editor `.cache` byte space it does — the section
  // tags ARE the effectDefinitions section ids the seeds anchor (fixture / bytes
  // path). In the LIVE self-describe walk the "section" is the fn-0x01 block id,
  // which bears no relation to the cache section tag, so no seed anchor wins.
  // We choose the mapping strategy from this evidence, NOT from the record
  // source, because a live-source walk of a cache-shaped fixture must still take
  // the anchored path and stay byte-identical (livewalk Case 11/12, cache:check).
  const asserted = [...(assertSeeds ?? new Set(Object.keys(seeds)))];
  const seedCoherent = (fam: string): boolean => {
    const top = topRepOf(fam);
    return top !== undefined && bySec.has(seeds[fam]) && top === repOf(seeds[fam]);
  };
  const coherent = asserted.filter(seedCoherent).length;
  const voteOnly = asserted.length > 0 && coherent === 0;

  const familyToTag = new Map<string, number>();
  const tagToFamily = new Map<number, string>();

  if (!voteOnly && coherent !== asserted.length) {
    // Mixed: some anchors win their vote, some don't. That is a genuine
    // disagreement (firmware drift or a port bug) within the cache-tag space,
    // NOT a clean switch to the live block-id space — fail loudly, as before.
    const fam = asserted.find((f) => !seedCoherent(f))!;
    const mine = pairScores.filter((p) => p[0] === fam).sort((a, b) => b[2] - a[2]);
    throw new Error(
      `cache assign: seed disagreement for ${fam} (anchored to section ${seeds[fam]}, ` +
        `vote picked ${mine.length ? `${mine[0][1]} @ ${mine[0][2]}` : 'nothing'})`,
    );
  }

  if (!voteOnly) {
    // ANCHORED (cache-tag space): pre-map every seed to its section anchor;
    // the vote fills the rest around them.
    for (const [fam, tag] of Object.entries(seeds)) {
      familyToTag.set(fam, tag);
      tagToFamily.set(tag, fam);
    }
  }
  // else VOTE-ONLY (live block-id space): no pre-mapping — the vote decides
  // every family (seeds are enforced only as existence checks below).

  /** Catalog params of `fam` with no record at all in section `t` (absent ids, not placeholders). */
  const absentIds = (fam: string, t: number): number => {
    const sec = bySec.get(t)!;
    let n = 0;
    for (const p of famParams.get(fam) ?? []) if (!sec.has(p.paramId)) n += 1;
    return n;
  };

  // Stable sort by descending score. A tie goes to the pair whose section holds more of the family's
  // catalog ids: the score only counts the ids a section HAS, so a smaller sibling table that matches
  // the shared rows equally well (an FM3 output table's level/pan rows also open its mixer table) must
  // not win by section order. Remaining ties keep pairScores insertion order.
  const ordered = pairScores
    .map((p, i) => [p, i, absentIds(p[0], p[1])] as const)
    .sort((a, b) => b[0][2] - a[0][2] || a[2] - b[2] || a[1] - b[1])
    .map(([p]) => p);

  for (const [fam, t, sc] of ordered) {
    if (familyToTag.has(fam) || tagToFamily.has(t)) continue;
    const famSize = (famParams.get(fam) ?? []).length;
    const sec = bySec.get(t)!;
    const floor = Math.max(5, Math.ceil(0.5 * Math.min(famSize, informativeSize(sec))));
    const exactCover = sc >= famSize && famSize === sec.size;
    if (sc < floor && !exactCover) continue;
    familyToTag.set(fam, t);
    tagToFamily.set(t, fam);
  }

  if (voteOnly) {
    // The seeds can't anchor a block-id space, but every seeded family denotes
    // a core block that MUST exist on the device — so each must still resolve
    // to some positively-scoring section. If the vote mapped none, a core block
    // was lost (bad walk / catalog mismatch) and the profile is untrustworthy.
    const missing = asserted.filter((f) => !familyToTag.has(f));
    if (missing.length > 0) {
      throw new Error(
        `cache assign: live vote found no section for seeded famil${
          missing.length === 1 ? 'y' : 'ies'
        } ${missing.join(', ')} (each seeded family must match a block with positive score)`,
      );
    }
  }

  const unmappedFamilies = fams.filter((f) => !familyToTag.has(f));
  const mappedTags = new Set<number>();
  for (const rep of familyToTag.values()) {
    for (const t of groupOf.get(rep) ?? [rep]) mappedTags.add(t);
  }
  const unmappedTags = allTags.filter((t) => !mappedTags.has(t));

  return {
    familyToTag,
    groupOf,
    degenerate,
    tableTags,
    unmappedFamilies,
    unmappedTags,
  };
}

// ---------------------------------------------------------------------------
// Public build
// ---------------------------------------------------------------------------

export interface BuildDeviceCacheOptions {
  /** AM4/VP4 value-list bounds are ordinals and must pass through without scaling. */
  enumBoundsAreOrdinals?: boolean;
  /**
   * Only these seeded families must WIN their own vote (default: all seeds).
   * Cross-device builds pass a subset when some seeds are trusted from a
   * validated mapping rather than a strong vote.
   */
  assertSeeds?: Set<string>;
  /**
   * Family -> selector param NAME used to derive that family's model roster.
   * Defaults to `<FAMILY>_TYPE`, with DELAY overridden to `DELAY_MODEL` (the
   * delay block's user-facing model list; `DELAY_TYPE` is the routing enum).
   */
  rosterSelectorOverrides?: Record<string, string>;
  /**
   * Section tag -> record count of the section as the source declared it, including records the
   * caller left out of `records` (a profile's editor-cache source omits the user name tables).
   * Replaces the counted records for every listed tag, so `rangeSections[F].recordCount` and
   * `unmappedSections[].recordCount` stay exact. Tags not listed keep the counted value; the
   * option never adds a section that has no ordinary record.
   */
  declaredCounts?: Readonly<Record<number, number>>;
  /**
   * Restricts the section vote: a family may be voted onto a section only when this returns true.
   * Byte-identical sections are first split by owner (the families this allows on each tag; see
   * `unownedTwinsFollow` for the tags it allows none on), then the check applies to the section the
   * vote picks (a group's first tag); the group's further tags follow it as instances. Seed anchors
   * are not checked. Absent (the default, and always in `buildCache`): every family may take every
   * section, and identical sections stay one group.
   *
   * A profile document passes it when the catalog allows it (./profileDoc.ts): in a live walk's
   * block-address space a block may only take the family whose reserved effect-id span holds it; in
   * the editor-cache tag space, with a catalog section inventory, a section may only take the family
   * the inventory lists for its tag (a tag the inventory does not list takes none).
   */
  allowFamily?: (family: string, tag: number) => boolean;
  /**
   * With `allowFamily`: a section no family may take that is byte-identical to a lower section a
   * family may take stays in that section's group (it follows the family as a further instance — a
   * copy of a known table, e.g. the modifier slots after the modifier block). Default false: such
   * sections form their own group and stay unassigned.
   */
  unownedTwinsFollow?: boolean;
}

const DEFAULT_ROSTER_OVERRIDES: Record<string, string> = { DELAY: 'DELAY_MODEL' };

/**
 * The derived row of one ordinary record, exactly as `buildDeviceCache` derives it for an
 * assigned family: display bounds (typecode-0x52 knob rule included), scale, step, typecode,
 * `enumCount`, device unit and measured taper, plus the cleaned label list of an enum record.
 */
export function rangeRowOf(
  r: CacheRecord | RawRecord,
  opts: { enumBoundsAreOrdinals?: boolean } = {},
): { row: RangeDef; labels?: string[] } {
  const measured = measuredTaper(r);
  const knob = isKnobRecord(r);
  // AM4/VP4 value-list bounds are raw ordinals; the record's default field is their count, not a scale.
  const scale = r.kind === 'enum' && opts.enumBoundsAreOrdinals ? 0 : r.def;
  const entry: RangeDef = {
    kind: r.kind,
    displayMin: knob ? KNOB_DISPLAY_MIN : displayOf(r.min, scale),
    displayMax: knob ? KNOB_DISPLAY_MAX : displayOf(r.max, scale),
    scale: f32clean(scale),
    step: f32clean(r.step),
    typecode: r.tc,
  };
  let labels: string[] | undefined;
  if (r.kind === 'enum') {
    entry.enumCount = r.count;
    labels = cleanLabels(r.values);
  }
  if (r.unit) entry.unit = r.unit; // device-true unit from the live-walk (view 0x00)
  // device-true taper from a FULL-mode live-walk sweep (reliable fits only;
  // 'flat'/'unknown' are unreliable and carry no taper). 'custom' also keeps
  // its sample points. Same threading pattern as `unit` above.
  if (measured) {
    entry.taper = measured.shape;
    if (measured.shape === 'custom') entry.taperPoints = measured.points.map(([n, v]) => [n, v] as const);
  } else if (knob) {
    entry.taper = 'linear'; // typecode-0x52 knob: linear 0..10 (no measured taper to prefer)
  }
  return labels === undefined ? { row: entry } : { row: entry, labels };
}

/**
 * A range row as the shipped catalogs carry it: the derived `RangeDef` plus the device default as the stored
 * u16 (`defaultRaw`: an enum's ordinal, a float's linearly normalised 0..65534 position) that the generator
 * adds. `rangeRowOf` never emits `defaultRaw` (a cache record has no default slot), so it is the one field of a
 * catalog row that does not survive `rangeRowOf(recordFromRow(row))`.
 */
export type CatalogRangeRow = RangeDef & { readonly defaultRaw?: number };

/** What `recordFromRow` needs besides the row. */
export interface RecordFromRowOptions {
  /** Parameter id the record sits at (default 0). */
  id?: number;
  /** Section tag / block address the record sits in (default 0). */
  section?: number;
  /** The row's label list (`enumOverrides[family][pid]`), for an enum row (default none). */
  labels?: readonly string[];
}

/** The f32 a decoded cache or definition reply would hold for `x`. */
const f32 = (x: number): number => Math.fround(x);

/**
 * A typecode-0x52 knob row exactly as `rangeRowOf` derives it: no unit, and no measured taper that is not
 * linear. Its display bounds are the fixed 0..10 of the rule, whatever the definition's own bounds were.
 */
function isKnobRow(row: Pick<RangeDef, 'kind' | 'typecode' | 'unit' | 'taper'>): boolean {
  return row.kind === 'float' && row.typecode === KNOB_TYPECODE && !row.unit && (row.taper === undefined || row.taper === 'linear');
}

/**
 * The record a range row stands for: the inverse of `rangeRowOf`, so `rangeRowOf(recordFromRow(row)).row`
 * equals `row` (but for `defaultRaw`, see `CatalogRangeRow`) for every row `rangeRowOf` can produce. The
 * display bounds go back through the display multiplier (`min = displayMin / scale`, `max = displayMax / scale`;
 * scale 0 shows the value as it is), `scale` becomes the record's `def` slot, an enum's `enumCount` its `count`
 * and `labels` its `values`; unit and a reliable linear / log / custom taper are kept as the walk reads them.
 * The returned record is a new object with byte position 0.
 *
 * What the row cannot say is invented, deterministically, and never shows in the derived row:
 *   - a typecode-0x52 knob row lost its definition bounds (the rule shows 0..10 whatever they were): the
 *     record spans `0 .. 10 / scale` (0..10 at scale 0), so its display is linear 0..10 either way;
 *   - the symbol-id-like fields of a float record (`t1`, `t2`) and an enum's `x` are 0.
 * An all-zero row (unused slot) becomes the all-zero float record the editor cache carries for it.
 * Rows `rangeRowOf` cannot produce (a taper `flat`, a typecode-0x52 row without its linear taper, an enum row
 * without a count) come back as the nearest record; whether they round-trip is for the caller to check.
 *
 * How the record is read back matters for one device family: an AM4/VP4 ordinal row (scale 0) must be read
 * through `rangeRowOf(rec, { enumBoundsAreOrdinals: true })` again; the invariant above assumes the default
 * display-scale reading, which is what the gen-3 catalogs use.
 */
export function recordFromRow(row: CatalogRangeRow, opts: RecordFromRowOptions = {}): CacheRecord {
  const { id = 0, section = 0 } = opts;
  const scale = row.scale;
  const knob = isKnobRow(row);
  const back = (display: number): number => f32(scale === 0 ? display : display / scale);
  const min = knob ? 0 : back(row.displayMin);
  const max = knob ? f32(scale > 0 ? KNOB_DISPLAY_MAX / scale : KNOB_DISPLAY_MAX) : back(row.displayMax);
  const base = { section, offset: 0, id, tc: row.typecode, min, max, def: f32(scale), step: f32(row.step) };
  const unit = row.unit !== undefined ? { unit: row.unit } : {};
  if (row.kind === 'enum') {
    const values = [...(opts.labels ?? [])];
    return { ...base, ...unit, kind: 'enum', count: row.enumCount ?? values.length, values, x: 0 };
  }
  let taper: FloatTaper | undefined;
  if (!knob && (row.taper === 'linear' || row.taper === 'log' || row.taper === 'custom')) {
    taper = {
      shape: row.taper,
      err: null,
      reliable: true,
      points: row.taper === 'custom' ? (row.taperPoints ?? []).map(([n, v]) => [n, v] as const) : [],
    };
  }
  return { ...base, ...unit, kind: 'float', t1: 0, t2: 0, ...(taper ? { taper } : {}) };
}

/** One section (cache section tag, or block address of a live walk) as `buildDeviceCacheDetailed` saw it. */
export interface DeviceCacheSection {
  /** Section tag (editor cache) or block address (live walk). */
  tag: number;
  /** Assigned family, also for a further instance tag of the family; `null` when unassigned. */
  family: string | null;
  /** A further tag of the family's instance group (not the group's first tag). */
  instance: boolean;
  /**
   * First tag of the byte-identical section group this section belongs to, when that is another
   * tag (assigned or not: the voter groups identical tables before it votes; a restricted vote
   * splits the groups by owner first, see `allowFamily`). Absent for a group's first tag and for a
   * section identical to no other.
   */
  instanceOf?: number;
  /** Parameter slots: ordinary records incl. placeholder slots (the family stride rule). */
  stride: number;
  /** Declared record count incl. special table records (and `declaredCounts`). */
  recordCount: number;
  /** pid -> record (ordinary ids only, placeholder slots included), ascending pid order. */
  rows: ReadonlyMap<number, CacheRecord>;
}

/** `buildDeviceCache` output plus every section it saw (assigned or not), ascending by tag. */
export interface DeviceCacheDetail {
  data: BuiltCacheData;
  sections: DeviceCacheSection[];
}

/**
 * Build the device-true cache tables from decoded records + a param catalog.
 *
 * @param records decoded cache records (from `parseCacheRecords`).
 * @param params  device param catalog rows (e.g. `FM3_PARAMS`).
 * @param seeds   family -> section-tag hardware anchors (e.g. `HW_SEEDS`).
 */
export function buildDeviceCache(
  records: readonly CacheRecord[],
  params: readonly DeviceParam[],
  seeds: Record<string, number>,
  opts: BuildDeviceCacheOptions = {},
): BuiltCacheData {
  return buildDeviceCacheDetailed(records, params, seeds, opts).data;
}

/**
 * `buildDeviceCache`, plus the per-section view a profile needs: every section with ordinary
 * records, its assigned family (or none), slot count, declared record count and rows. `data` is
 * exactly what `buildDeviceCache` returns for the same input.
 */
export function buildDeviceCacheDetailed(
  records: readonly CacheRecord[],
  params: readonly DeviceParam[],
  seeds: Record<string, number>,
  opts: BuildDeviceCacheOptions = {},
): DeviceCacheDetail {
  // by_sec: ordinary records only (id < 0xff00), first occurrence per id wins.
  const bySec = new Map<number, Sec>();
  const declared = new Map<number, number>(); // section tag -> total record count
  // Live-walk placeholder rows (flagged inner empty slots) are provisional: they become slots only
  // in a table-shaped section. In a sparse id space an id nobody defines is a gap, not a slot —
  // counting it would inflate that section's stride far beyond the editor cache's.
  const provisional = new Map<number, CacheRecord[]>();
  for (const r of records) {
    if (r.kind === 'float' && r.placeholder) {
      let rows = provisional.get(r.section);
      if (!rows) provisional.set(r.section, (rows = []));
      rows.push(r);
      continue;
    }
    declared.set(r.section, (declared.get(r.section) ?? 0) + 1);
    if (r.id >= 0xff00) continue;
    let sec = bySec.get(r.section);
    if (!sec) {
      sec = new Map<number, CacheRecord>();
      bySec.set(r.section, sec);
    }
    if (!sec.has(r.id)) sec.set(r.id, r);
  }
  for (const [tag, rows] of provisional) {
    const sec = bySec.get(tag);
    if (!sec || !isTableShaped(sec)) continue;
    for (const r of rows) {
      if (sec.has(r.id)) continue;
      sec.set(r.id, r);
      declared.set(tag, (declared.get(tag) ?? 0) + 1);
    }
  }
  if (opts.declaredCounts) {
    for (const [tag, n] of Object.entries(opts.declaredCounts)) {
      if (declared.has(Number(tag))) declared.set(Number(tag), n);
    }
  }

  const famParams = paramsByFamily(params);
  const { familyToTag, groupOf, unmappedFamilies, unmappedTags } = assignSections(
    bySec,
    famParams,
    seeds,
    opts.assertSeeds,
    opts.allowFamily,
    opts.unownedTwinsFollow === true,
  );

  const enumOverrides: Record<string, Record<string, string[]>> = {};
  const ranges: Record<string, Record<number, RangeDef>> = {};
  const rangeSections: Record<string, RangeSectionMeta> = {};

  for (const [fam, tag] of familyToTag) {
    const sec = bySec.get(tag)!;
    const eo: Record<string, string[]> = {};
    const rg: Record<number, RangeDef> = {};
    for (const pid of [...sec.keys()].sort((a, b) => a - b)) {
      const { row, labels } = rangeRowOf(sec.get(pid)!, {
        enumBoundsAreOrdinals: opts.enumBoundsAreOrdinals,
      });
      if (labels !== undefined) eo[String(pid)] = labels;
      rg[pid] = row;
    }
    if (Object.keys(eo).length > 0) enumOverrides[fam] = eo;
    ranges[fam] = rg;

    const grp = groupOf.get(tag) ?? [tag];
    const meta: RangeSectionMeta = {
      sectionTag: tag,
      // Slot count incl. placeholder slots. A live walk keeps inner empty slots as placeholders
      // (table-shaped sections only, see above) but cannot see trailing ones, so for a live source
      // this is a lower bound whenever the table ends in unused slots or `missingSlots > 0` (see
      // RangeSectionMeta.stride). Not maxId + 1: sparse system sections span far more ids than
      // they have slots.
      stride: sec.size,
      recordCount: declared.get(tag) ?? sec.size,
    };
    if (grp.length > 1) meta.instanceTags = [...grp];
    rangeSections[fam] = meta;
  }

  // Rosters: per family, the model list at the family's selector paramId.
  const rosterOverrides = { ...DEFAULT_ROSTER_OVERRIDES, ...opts.rosterSelectorOverrides };
  const rosters: Record<string, TypeModel[]> = {};
  for (const [fam] of familyToTag) {
    const selName = rosterOverrides[fam] ?? `${fam}_TYPE`;
    const sel = (famParams.get(fam) ?? []).find((p) => p.name === selName);
    if (!sel) continue;
    const labels = enumOverrides[fam]?.[String(sel.paramId)];
    if (!labels) continue;
    rosters[fam] = labels.map((name, value) => ({
      value,
      name,
      manufacturer: null,
      basedOn: null,
    }));
  }

  // Cab/IR banks: FACTORY 1/2 + LEGACY only (firmware content); user banks skipped.
  const cabIrs: Record<string, string[]> = {};
  for (const r of records) {
    if (r.kind === 'enum' && CAB_BANK_IDS[r.id] !== undefined) {
      cabIrs[CAB_BANK_IDS[r.id]] = r.values.map((v) => v.replace(/\s+$/, ''));
    }
  }

  const unmappedSections = unmappedTags.map((t) => ({
    sectionTag: t,
    recordCount: declared.get(t) ?? 0,
    wireStride: bySec.get(t)?.size ?? 0,
  }));

  // Per-section view: every tag with ordinary records, assigned (family or further instance) or not.
  const famOfTag = new Map<number, { family: string; instance: boolean }>();
  for (const [fam, tag] of familyToTag) {
    for (const t of groupOf.get(tag) ?? [tag]) famOfTag.set(t, { family: fam, instance: t !== tag });
  }
  const sections: DeviceCacheSection[] = [...bySec.keys()]
    .sort((a, b) => a - b)
    .map((tag) => {
      const sec = bySec.get(tag)!;
      const rows = new Map<number, CacheRecord>();
      for (const pid of [...sec.keys()].sort((a, b) => a - b)) rows.set(pid, sec.get(pid)!);
      const f = famOfTag.get(tag);
      const first = (groupOf.get(tag) ?? [tag])[0]!;
      return {
        tag,
        family: f ? f.family : null,
        instance: f ? f.instance : false,
        ...(first !== tag ? { instanceOf: first } : {}),
        stride: sec.size,
        recordCount: declared.get(tag) ?? sec.size,
        rows,
      };
    });

  return {
    data: {
      enumOverrides,
      ranges,
      rangeSections,
      rosters,
      cabIrs,
      unmappedSections,
      unmappedFamilies,
    },
    sections,
  };
}
