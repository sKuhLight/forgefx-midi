/**
 * FM3 full-body preset-body SYNTHESIS from a converted IR — the faithful
 * alternative to edit-in-place (presetAuthorIr.ts).
 *
 * ─── APPROACH: scaffold-anchored template-clone (NOT zero-build) ──────────
 * A clean FM3 scaffold supplies three regions VERBATIM:
 *   - the prelude [0x000 .. chainStart]: word0/1, the scene-name region, the grid,
 *     the fixed setup, the scene controllers, and the 32 modifier slots;
 *   - the trailing region [after the last chain record .. decompSize];
 * and the synthesizer REPLACES wholesale, inside that carried image:
 *   - the scene names (body 0x004), the routing grid (body 0x104), and the
 *     ENTIRE block chain (0x120E →).
 * Each synthesized block is a CLONE of a real per-family block record
 * (blockTemplates.generated.ts) — so header words 18-22 and every UNCATALOGED
 * param slot keep the device's real defaults — overlaid with the IR block's
 * type (`typeFieldByteOffset`) and cataloged params (`writeBlockParam`), then
 * anchored by writing its grid eid signature (`[eid][8 zero bytes]`) 12 bytes
 * below the walk header so BOTH decoders (`walkBlocks` geometry walk and
 * `findBlockHeader` eid scan) resolve it.
 *
 * ─── SCOPE / SAFETY ───────────────────────────────────────────────────────
 *  - FM3 ONLY (model 0x11). FM9/III/AM4/VP4 refused (uncalibrated write model).
 *  - Families with no harvested template, or a geometry variant that was not
 *    templated, are SKIPPED and reported — never zero-built.
 *  - Cab IR selection + amp channels B/C/D are template-carried, not synthesized
 *    (the IR carries only channel A) — documented, not round-trip-asserted.
 *  - FILE-level round-trip validity is NOT device acceptance: a hardware load
 *    test on a real FM3 is still required.
 */

import {
  getProfile,
  typeFieldByteOffset,
  EFFECT_BASES,
  MODEL_FM3,
  MODEL_FM9,
  MODEL_AXE_FX_III,
  type DeviceProfile,
  type Gen3Block,
} from './presetBody.js';
import {
  gen3BlockParamModel,
  writeBlockParam,
  valueToRaw,
  type Gen3BodyLayout,
  type Gen3BlockParamTables,
} from './blockParams.js';
import {
  FM3_BLOCK_TEMPLATES,
  FM3_SCAFFOLD_PRELUDE,
  FM3_SCAFFOLD_TRAILING,
  FM3_SCAFFOLD_SYX,
  type Fm3BlockTemplate,
} from './fm3/blockTemplates.generated.js';
import {
  FM9_BLOCK_TEMPLATES,
  FM9_SCAFFOLD_CHAIN_START,
  FM9_SCAFFOLD_PRELUDE,
  FM9_SCAFFOLD_TRAILING,
  FM9_SCAFFOLD_SYX,
} from './fm9/blockTemplates.generated.js';
import {
  AXE3_BLOCK_TEMPLATES,
  AXE3_SCAFFOLD_CHAIN_START,
  AXE3_SCAFFOLD_PRELUDE,
  AXE3_SCAFFOLD_TRAILING,
  AXE3_SCAFFOLD_SYX,
} from './axe-fx-iii/blockTemplates.generated.js';
import { resolveFamily } from '../../convert/families.js';

// ── layout constants (verified in presetBody.ts) ──────────────────────────
const BLOCK_HEADER_WORDS = 23;
/** FM3's first real block body offset (constant across its 10 fixtures). FM9/III
 *  derive their chain start from the scaffold prelude length (per-device). */
const FM3_CHAIN_START = 0x120e;

/** Structural block-template shape shared by FM3/FM9/Axe-Fx III generated tables
 *  (Fm3BlockTemplate / Fm9BlockTemplate / Axe3BlockTemplate are all this shape). */
export type Gen3BlockTemplate = Fm3BlockTemplate;
/** Scene-name region: 8 x 32-byte ASCII at body 0x004. */
const SCENE_NAME_BASE = 0x004;
const SCENE_NAME_SLOT = 32;
const SCENE_NAME_COUNT = 8;
/** Routing grid base (column-major, 2 words/cell). */
const GRID_BASE = 0x104;
/** The eid signature sits this many bytes below the walk header. */
const HEADER_PRELUDE_GAP = 12;

// ── IR-ish input (a permissive ConverterPreset slice) ─────────────────────

/** One param to overlay. `paramId` is the FM3 body param address. Value source
 *  priority follows `valueToRaw`: `normalized` → range-inverted `value` → raw. */
export interface SynthParam {
  paramId?: number;
  normalized?: number;
  value?: number;
  min?: number;
  max?: number;
  log?: boolean;
}

/** One IR grid cell (blocks AND shunts). */
export interface SynthGridCell {
  row: number;
  col: number;
  effectId?: number;
  routeFlag?: number;
  /** The block key this cell maps to (absent for shunts / unmatched cells). */
  blockKey?: string;
}

/** One IR block. Matched to a template + placement by its grid cell (`key`). */
export interface SynthBlock {
  /** Stable key `<family><instance>` (== a gridCell.blockKey). */
  key: string;
  /** Converter family slug (e.g. "amp"); used only for reporting. */
  family?: string;
  /** Type/model ordinal to write (skipped for Cab / un-typed families). */
  typeValue?: number;
  params?: SynthParam[];
}

/** The ConverterPreset slice this synthesizer consumes. */
export interface SynthPreset {
  name?: string;
  sceneNames?: string[];
  blocks?: SynthBlock[];
  routing?: { gridCells?: SynthGridCell[] };
}

// ── report shapes ──────────────────────────────────────────────────────────

export interface SynthPlacedParam {
  paramId: number;
  channel: number;
  raw: number;
}
export interface SynthPlacedBlock {
  key: string;
  displayName: string;
  eid: number;
  cols: number;
  rows: number;
  /** Body offset of the walk header. */
  offset: number;
  templateFrom: string;
  typeWritten?: number;
  params: SynthPlacedParam[];
}
export interface SynthSkip {
  key?: string;
  family?: string;
  displayName?: string;
  reason: string;
}
export interface SynthBodyResult {
  body: Uint8Array;
  placed: SynthPlacedBlock[];
  skipped: SynthSkip[];
}

// ── region writers ─────────────────────────────────────────────────────────

/** Write up to 8 scene names (ASCII, NUL-padded to 32 bytes) at body 0x004. */
export function writeSceneNames(body: Uint8Array, names: readonly string[] | undefined): void {
  if (!names) return;
  const enc = new TextEncoder();
  for (let i = 0; i < SCENE_NAME_COUNT; i++) {
    const start = SCENE_NAME_BASE + i * SCENE_NAME_SLOT;
    body.fill(0, start, start + SCENE_NAME_SLOT);
    const s = names[i];
    if (s == null) continue;
    const bytes = enc.encode(s).subarray(0, SCENE_NAME_SLOT - 1); // keep a NUL terminator
    body.set(bytes, start);
  }
}

/**
 * Poke the routing grid (inverse of `parseGrid`): clear the grid table, then
 * write each cell's effect id + route flag, column-major, 2 words/cell.
 */
export function synthGrid(
  body: Uint8Array,
  cells: readonly SynthGridCell[] | undefined,
  profile: DeviceProfile,
): void {
  const rows = profile.gridRows;
  const cols = profile.gridCols;
  const wordsPerCol = rows * 2;
  const tableWords = cols * wordsPerCol;
  body.fill(0, GRID_BASE, GRID_BASE + tableWords * 2);
  if (!cells) return;
  const w16 = (wordOff: number, v: number): void => {
    const o = GRID_BASE + wordOff * 2;
    body[o] = v & 0xff;
    body[o + 1] = (v >> 8) & 0xff;
  };
  for (const c of cells) {
    const eid = c.effectId ?? 0;
    if (eid === 0) continue;
    if (c.row < 0 || c.row >= rows || c.col < 0 || c.col >= cols) continue;
    const idx = c.col * wordsPerCol + c.row * 2;
    w16(idx, eid);
    w16(idx + 1, c.routeFlag ?? 0);
  }
}

/** Write a block's eid signature ([eid u16][8 zero bytes]) at `offset - 12` —
 *  the anchor `findBlockHeader` locates. Byte -2/-1 (scene-0 channel) is left. */
function writeEidSignature(body: Uint8Array, offset: number, eid: number): void {
  const sig = offset - HEADER_PRELUDE_GAP;
  body[sig] = eid & 0xff;
  body[sig + 1] = (eid >> 8) & 0xff;
  body.fill(0, sig + 2, sig + 10); // 8 zero bytes
}

// ── block-chain synthesis ──────────────────────────────────────────────────

interface Resolved {
  block: SynthBlock;
  /** Display name used for the type-location lookup (template name for a cloned
   *  block; the EFFECT_BASES family name for a catalog-geometry-built block). */
  displayName: string;
  /** The block's actual grid effect id (written as the record signature). */
  eid: number;
  /** Record geometry (word15 cols × word16 rows). */
  cols: number;
  rows: number;
  /** The clone source, when this block is built by cloning a real record. Absent
   *  when the block is built from catalog geometry + defaults (buildCatalogBlock). */
  template?: Gen3BlockTemplate;
}

// ── per-model synthesis bundle (templates + geometry + scaffold) ────────────
//
// FM3 (0x11) is live-hardware calibrated with 25 template families + 3 harvested
// geometry extras (10 diverse fixtures). FM9 (0x12) + Axe-Fx III (0x10) are
// harvested from the single community "Devs Gift Of Tone" preset each carries, so
// they template exactly the 9 families that preset places (Input/Output/PEQ/Amp/
// Cab/Delay/Wah/Vol-Pan/Drive). Their geometry table is derived from the templates
// (byte-exact), with NO extras — every other family stays skipped+reported until a
// rig capture places it (identical discipline to the untemplated FM3 families).

interface Gen3SynthModel {
  templates: Readonly<Record<number, Gen3BlockTemplate>>;
  geometry: Readonly<Record<number, { cols: number; rows: number }>>;
  chainStart: number;
  scaffoldPrelude: readonly number[];
  scaffoldTrailing: readonly number[];
  scaffoldSyx: readonly number[];
}

/** Verified per-model synthesis bundle; throws for uncalibrated models (VP4/AM4).
 *  Lazily assembled so the module-level geometry consts are defined first. */
function getSynthModel(modelId: number): Gen3SynthModel {
  if (typeof modelId !== 'number' || !Number.isInteger(modelId)) {
    throw new Error(
      `gen-3 preset synthesis: a model byte is REQUIRED (got ${String(modelId)}) — ` +
        'there is no default device (W-CORE C2/R11)',
    );
  }
  switch (modelId) {
    case MODEL_FM3:
      return {
        templates: FM3_BLOCK_TEMPLATES,
        geometry: FM3_BLOCK_GEOMETRY,
        chainStart: FM3_CHAIN_START,
        scaffoldPrelude: FM3_SCAFFOLD_PRELUDE,
        scaffoldTrailing: FM3_SCAFFOLD_TRAILING,
        scaffoldSyx: FM3_SCAFFOLD_SYX,
      };
    case MODEL_FM9:
      return {
        templates: FM9_BLOCK_TEMPLATES,
        geometry: FM9_BLOCK_GEOMETRY,
        chainStart: FM9_SCAFFOLD_CHAIN_START,
        scaffoldPrelude: FM9_SCAFFOLD_PRELUDE,
        scaffoldTrailing: FM9_SCAFFOLD_TRAILING,
        scaffoldSyx: FM9_SCAFFOLD_SYX,
      };
    case MODEL_AXE_FX_III:
      return {
        templates: AXE3_BLOCK_TEMPLATES,
        geometry: AXE3_BLOCK_GEOMETRY,
        chainStart: AXE3_SCAFFOLD_CHAIN_START,
        scaffoldPrelude: AXE3_SCAFFOLD_PRELUDE,
        scaffoldTrailing: AXE3_SCAFFOLD_TRAILING,
        scaffoldSyx: AXE3_SCAFFOLD_SYX,
      };
    default:
      throw new Error(
        `gen-3 preset synthesis is not calibrated for model 0x${modelId.toString(16)} ` +
          `(supported: 0x10 Axe-Fx III, 0x11 FM3, 0x12 FM9). VP4/AM4 have no harvested templates.`,
      );
  }
}

/** True when full-body synthesis has a calibrated bundle for this model. */
export function hasSynthModel(modelId: number): boolean {
  return modelId === MODEL_FM3 || modelId === MODEL_FM9 || modelId === MODEL_AXE_FX_III;
}

/** Base grid effect id for an eid (instances 1..4 occupy base..base+3). */
function eidBase(eid: number): number | null {
  if (eid in EFFECT_BASES) return eid;
  for (const baseStr of Object.keys(EFFECT_BASES)) {
    const base = Number(baseStr);
    if (eid > base && eid <= base + 3) return base;
  }
  return null;
}

/** Display label for a skip message (best-effort). */
function eidLabel(eid: number): string {
  const base = eidBase(eid);
  return base != null ? `${EFFECT_BASES[base]}(${eid})` : `eid_${eid}`;
}

/** Converter family slug → FM3 BASE grid effect id, inverted from `EFFECT_BASES`
 *  (the authoritative grid-eid → block table) via `resolveFamily`, RESTRICTED to
 *  eids the synthesizer can BUILD — those with a harvested clone template OR an
 *  authoritative geometry entry (FM3_BLOCK_GEOMETRY). So a cross-device block only
 *  lands on a real FM3 grid slot it can synthesize (clone or catalog-build). A
 *  family with neither (e.g. Formant @98, Mixer @126) is intentionally absent → its
 *  blocks are dropped + reported. Object key order is numeric-ascending, so the
 *  LOWEST eid for a family wins as its base (base..base+3 are the four instances).
 *  Cached. */
const _familyToBaseEid = new Map<number, Map<string, number>>();
function familyToBaseEid(modelId: number): Map<string, number> {
  const cached = _familyToBaseEid.get(modelId);
  if (cached) return cached;
  const { templates, geometry } = getSynthModel(modelId);
  const m = new Map<string, number>();
  for (const [eidStr, label] of Object.entries(EFFECT_BASES)) {
    const eid = Number(eidStr);
    if (!(eid in templates) && !(eid in geometry)) continue;
    const fam = resolveFamily(label);
    if (fam && !m.has(fam)) m.set(fam, eid);
  }
  _familyToBaseEid.set(modelId, m);
  return m;
}

/**
 * Assign FM3 grid EFFECT IDS to a converted IR's grid cells — the authoritative
 * addressing every consumer keys on (the Axis grid editor's effectId→blockKey map
 * AND codec synthesis). Idempotent + safe to call at CONVERSION time so the
 * `/preset/convert` response the UI edits AND the export IR both carry distinct,
 * stable eids (rather than deferring assignment to synthesis, which left the
 * cross-device UI grid with every cell's effectId undefined → all cells collapsing
 * onto one block — FORGEFXMID-43).
 *
 * A same-device (FM3→FM3) IR already carries FM3 effect ids on its cells and is
 * returned untouched (its SOURCE grid layout is authoritative — never clobbered).
 * A CROSS-DEVICE conversion (FM9 / Axe-Fx III → FM3) carries cells with `blockKey`
 * but NO `effectId`; this assigns each block an FM3 base eid from its FAMILY (with
 * base+1..3 for repeated families, in grid signal order — the exact assignment the
 * synthesizer expects, so the authored body is byte-identical), fills the existing
 * cells' `effectId` (preserving routeFlag/fromRows), and appends a cell for any
 * block that had none. Blocks whose FM3 family has no grid block (no template AND no
 * geometry) get NO eid — they are dropped + reported by `resolveBlocks` at synthesis
 * (the single skip authority), never guessed.
 */
export function assignGridEffectIds(ir: SynthPreset, modelId: number): SynthPreset {
  const cells = ir.routing?.gridCells ?? [];
  const blocks = ir.blocks ?? [];
  if (blocks.length === 0) return ir;
  // Already addressed (any placed cell carries an effect id) → leave verbatim
  // (same-device source grid, or a prior assignGridEffectIds pass — idempotent).
  if (cells.some((c) => c.effectId != null && c.effectId > 0 && c.blockKey != null)) return ir;

  const famToBase = familyToBaseEid(modelId);
  const blockByKey = new Map<string, SynthBlock>();
  for (const b of blocks) blockByKey.set(b.key, b);

  // Signal order = the cells' left-to-right / top-to-bottom order (the engine lays a
  // cross-device chain out this way); blocks with no cell fall to the end.
  const cellKeys = cells
    .filter((c) => c.blockKey != null)
    .slice()
    .sort((a, b) => a.col - b.col || a.row - b.row)
    .map((c) => c.blockKey!);
  const orderedKeys = [...cellKeys];
  for (const b of blocks) if (!orderedKeys.includes(b.key)) orderedKeys.push(b.key);

  const instanceByBase = new Map<number, number>();
  const eidByKey = new Map<string, number>();
  const seen = new Set<string>();
  for (const key of orderedKeys) {
    if (seen.has(key)) continue;
    seen.add(key);
    const block = blockByKey.get(key);
    if (!block) continue;
    const base = block.family != null ? famToBase.get(block.family) : undefined;
    if (base == null) continue; // un-buildable family → no eid; resolveBlocks reports the drop
    const inst = instanceByBase.get(base) ?? 0;
    instanceByBase.set(base, inst + 1);
    eidByKey.set(key, base + Math.min(inst, 3)); // instances 1..4 → base..base+3
  }

  const placedFromCells = new Set<string>();
  // `...c` PRESERVES each cell's routeFlag/fromRows (the drawn connections) while
  // filling the FM3 effect id; shunt/pass-through cells (blockKey null, e.g. an
  // effect_id > 1023) fall through the else and are carried verbatim.
  const newCells: SynthGridCell[] = cells.map((c) => {
    if (c.blockKey != null && eidByKey.has(c.blockKey)) {
      placedFromCells.add(c.blockKey);
      return { ...c, effectId: eidByKey.get(c.blockKey)! };
    }
    return c;
  });
  let nextCol = newCells.reduce((mx, c) => Math.max(mx, c.col), -1) + 1;
  for (const key of orderedKeys) {
    if (!eidByKey.has(key) || placedFromCells.has(key)) continue;
    newCells.push({ row: 0, col: nextCol++, effectId: eidByKey.get(key)!, blockKey: key });
  }

  return { ...ir, routing: { ...(ir.routing ?? {}), gridCells: newCells } };
}

/** Thin FM3 alias for `assignGridEffectIds` — preserved for existing callers. */
export function assignFm3GridEffectIds(ir: SynthPreset): SynthPreset {
  return assignGridEffectIds(ir, MODEL_FM3);
}

/**
 * Resolve each IR block to a template + grid eid, in canonical (grid signal)
 * order; unresolvable blocks are recorded as skips. Blocks are matched to grid
 * cells by the cell's `blockKey` (carried straight from the IR). The TEMPLATE is
 * chosen by the cell's BASE GRID EFFECT ID (not the cols-based walk name), which
 * is how the grid + `readBlockParams` identify a block — so Input (eid 37) picks
 * the cols-10 record and Output (eid 42) the cols-26 record, unambiguously.
 */
function resolveBlocks(ir: SynthPreset, modelId: number, skipped: SynthSkip[]): Resolved[] {
  const { templates, geometry } = getSynthModel(modelId);
  const cells = ir.routing?.gridCells ?? [];
  const resolved: Resolved[] = [];
  const placedCells = cells
    .filter((c) => c.effectId != null && c.effectId > 0 && c.effectId <= 1000 && c.blockKey != null)
    .slice()
    .sort((a, b) => a.col - b.col || a.row - b.row); // grid signal-ish order

  const blockByKey = new Map<string, SynthBlock>();
  for (const b of ir.blocks ?? []) blockByKey.set(b.key, b);

  const usedKeys = new Set<string>();
  for (const cell of placedCells) {
    const key = cell.blockKey!;
    if (usedKeys.has(key)) continue;
    const eid = cell.effectId!;
    const block = blockByKey.get(key);
    if (block == null) continue; // no IR block carries this cell
    const base = eidBase(eid);
    const template = base != null ? templates[base] : undefined;
    const geom = base != null ? geometry[base] : undefined;
    if (template) {
      // Preferred: clone a real record (preserves header words 18-22 + uncataloged slots).
      usedKeys.add(key);
      resolved.push({ block, displayName: template.displayName, eid, cols: template.cols, rows: template.rows, template });
    } else if (base != null && geom) {
      // No template but authoritative geometry: build from catalog + defaults.
      usedKeys.add(key);
      resolved.push({ block, displayName: EFFECT_BASES[base] ?? eidLabel(eid), eid, cols: geom.cols, rows: geom.rows });
    } else {
      skipped.push({ key, displayName: eidLabel(eid), family: block.family, reason: `no template or geometry for ${eidLabel(eid)}` });
      continue;
    }
  }
  // Report every IR block that never landed — one whose FM3 family has no grid block
  // (no template AND no geometry), so `assignFm3GridEffectIds` gave it no eid and no
  // placed cell reached it here. This is the single skip authority (the assignment step
  // no longer reports), so the export fidelity/"K families have no FM3 template" count
  // stays accurate whether eids were assigned at conversion or synthesis time.
  const placedKeys = new Set(resolved.map((r) => r.block.key));
  const reportedKeys = new Set(skipped.map((s) => s.key).filter((k): k is string => k != null));
  for (const b of ir.blocks ?? []) {
    if (b.family == null || placedKeys.has(b.key) || reportedKeys.has(b.key)) continue;
    skipped.push({ key: b.key, family: b.family, displayName: b.family, reason: `no template or geometry for ${b.family}` });
  }
  return resolved;
}

/** Record byte size for a resolved block (23-word header + cols*rows param words). */
function resolvedSize(r: Resolved): number {
  return r.template ? r.template.bytes.length : (BLOCK_HEADER_WORDS + r.cols * r.rows) * 2;
}

/**
 * Assemble the full decompressed gen-3 body for `modelId` (0x10/0x11/0x12):
 * carried prelude (scene names + grid overwritten) + a fresh block chain
 * (template clones with type + params + eid signatures) + carried trailing.
 * Returns the body and a placement report. The chain begins at the prelude
 * length (per-device: FM3 0x120e, FM9/III derived from their scaffold).
 */
export function buildGen3Body(
  ir: SynthPreset,
  scaffold: { prelude: Uint8Array; trailing: Uint8Array },
  modelId: number,
): SynthBodyResult {
  const model = getSynthModel(modelId); // throws for uncalibrated models
  const profile = getProfile(modelId);
  const { tables, layout } = gen3BlockParamModel(modelId);
  const skipped: SynthSkip[] = [];

  // The chain begins exactly where the prelude ends. The default scaffold's
  // prelude length equals the model's chain start; a caller-supplied scaffold
  // pins its own (the grid + scene-name writes are at fixed low offsets, so any
  // prelude that spans them works). Guard against an obviously-too-short prelude.
  const chainStart = scaffold.prelude.length;
  const gridTableBytes = profile.gridCols * profile.gridRows * 2 * 2;
  if (chainStart < GRID_BASE + gridTableBytes) {
    throw new Error(
      `buildGen3Body: scaffold prelude ${chainStart} bytes too short for a ${profile.name} grid ` +
        `(need >= ${GRID_BASE + gridTableBytes}); expected ~${model.chainStart}`,
    );
  }

  // Ensure grid effect ids on the cells (idempotent — a no-op when the IR was
  // already addressed at conversion time via assignGridEffectIds; assigns for a
  // raw cross-device IR). resolveBlocks reports any block that never lands.
  const normIr = assignGridEffectIds(ir, modelId);
  const resolved = resolveBlocks(normIr, modelId, skipped);
  const chainLen = resolved.reduce((n, r) => n + resolvedSize(r), 0);

  const body = new Uint8Array(chainStart + chainLen + scaffold.trailing.length);
  body.set(scaffold.prelude, 0);

  // Overwrite scene names + grid inside the carried prelude.
  writeSceneNames(body, normIr.sceneNames);
  synthGrid(body, normIr.routing?.gridCells, profile);

  // Place each block's record back-to-back from chainStart: a clone of a real
  // record where a template exists (fidelity), else a fresh catalog-geometry
  // record (geometry + every cataloged slot filled with its defaultRaw).
  const placed: SynthPlacedBlock[] = [];
  const placedResolved: Resolved[] = []; // parallel to `placed`, for the overlay pass
  let offset = chainStart;
  for (const r of resolved) {
    let recBytes: Uint8Array;
    if (r.template) {
      recBytes = r.template.bytes as unknown as Uint8Array;
    } else {
      const built = buildCatalogBlock(eidBase(r.eid) ?? r.eid, model.geometry, layout, tables);
      // resolveBlocks only admits template-less blocks that HAVE geometry, so
      // buildCatalogBlock cannot be null here; guard defensively.
      if (!built) {
        skipped.push({ key: r.block.key, displayName: r.displayName, reason: `catalog build failed (no geometry) for ${eidLabel(r.eid)}` });
        continue;
      }
      recBytes = built.bytes;
    }
    body.set(recBytes, offset);
    placed.push({
      key: r.block.key,
      displayName: r.displayName,
      eid: r.eid,
      cols: r.cols,
      rows: r.rows,
      offset,
      templateFrom: r.template ? r.template.sourceFixture : 'catalog-geometry',
      params: [],
    });
    placedResolved.push(r);
    offset += recBytes.length;
  }
  const chainEnd = offset;
  body.set(scaffold.trailing, chainEnd);

  // Overlay type + params (placed[] and placedResolved[] are aligned 1:1).
  for (let i = 0; i < placed.length; i++) {
    overlayBlock(body, placedResolved[i], placed[i], profile, layout, tables, skipped);
  }

  // Anchor every block with its eid signature (final pass: block N's signature
  // lives in the reserved tail of block N-1's record, so write it last).
  for (const p of placed) writeEidSignature(body, p.offset, p.eid);

  return { body, placed, skipped };
}

function overlayBlock(
  body: Uint8Array,
  r: Resolved,
  p: SynthPlacedBlock,
  profile: DeviceProfile,
  layout: Gen3BodyLayout,
  tables: Gen3BlockParamTables,
  skipped: SynthSkip[],
): void {
  const displayName = r.displayName;
  // A Gen3Block-like view of the placed block for typeFieldByteOffset.
  const view: Gen3Block = {
    block: displayName,
    cols: r.cols,
    rows: r.rows,
    offset: p.offset,
    params_offset: p.offset + BLOCK_HEADER_WORDS * 2,
  };
  const header = p.offset - HEADER_PRELUDE_GAP;

  // ── type ──
  if (r.block.typeValue != null) {
    if (displayName === 'Cab') {
      skipped.push({ key: r.block.key, displayName, reason: 'Cab type is not swappable (DynaCab indices)' });
    } else if (profile.typeLocations[displayName] == null) {
      skipped.push({ key: r.block.key, displayName, reason: `no type-location rule for "${displayName}"` });
    } else {
      const off = typeFieldByteOffset(view, 'A', profile);
      const v = r.block.typeValue & 0xffff;
      body[off] = v & 0xff;
      body[off + 1] = (v >> 8) & 0xff;
      p.typeWritten = r.block.typeValue;
    }
  }

  // ── params ──
  for (const param of r.block.params ?? []) {
    if (param.paramId == null || !Number.isInteger(param.paramId)) {
      skipped.push({ key: r.block.key, displayName, reason: 'param has no integer paramId' });
      continue;
    }
    let raw: number;
    try {
      raw = valueToRaw(param);
    } catch (e) {
      skipped.push({ key: r.block.key, displayName, reason: `valueToRaw failed: ${(e as Error).message}` });
      continue;
    }
    const channel = 0; // the IR carries channel A only (amp B/C/D stay template-carried)
    try {
      writeBlockParam(body, header, layout, param.paramId, channel, raw);
    } catch (e) {
      skipped.push({ key: r.block.key, displayName, reason: `writeBlockParam failed (pid ${param.paramId}): ${(e as Error).message}` });
      continue;
    }
    p.params.push({ paramId: param.paramId, channel, raw });
  }
}

// ── catalog/defaults-driven block builder (FORGEFXMID-40) ────────────────────
//
// The alternative to template-clone: build a block record from AUTHORITATIVE
// geometry + every cataloged param slot filled with its catalog `defaultRaw`
// (from the live self-describe walk, imported FORGEFXMID-39), uncataloged slots
// left 0, ready for the same type + IR overlay as a cloned template. This
// synthesizes families ABSENT from every clone fixture (Vol/Pan, PEQ, Synth)
// WITHOUT a donor preset, and is wired into buildGen3Body as the no-template
// fallback (clone stays the preferred fidelity path).
//
// ── GEOMETRY (the hard constraint) ──────────────────────────────────────────
// A block record is (23 header words + cols*rows param words)*2 bytes, where
// cols = header word15 (per-channel param count) and rows = header word16
// (channel count). `walkBlocks` reads both to size the record and advance the
// chain, so BOTH must be exact or the whole chain misparses. The ONLY authoritative
// source for word15xword16 is a real decoded body. FM3_BLOCK_GEOMETRY therefore
// carries only geometry read from real FM3 preset bodies: the 25 clone-fixture
// families (byte-derived from the templates) plus three read from FM3 presets
// beyond the 10 fixtures (PEQ 54, Vol/Pan 102, Synth 130 — via a RAW chain walk of
// word15/word16 + the offset-12 eid signature), each cross-checked to reproduce
// the 25-family ground truth first.
//
// Families NO available preset places (Formant 98, Mixer 126, Megatap 138,
// Ten-Tap 158, Resonator 162, Looper 166, Multiplexer 191) have NO authoritative
// geometry — per the FORGEFXMID-40 rigor rule they are NOT guessed (no
// FM3_BLOCK_GEOMETRY entry) and stay skipped+reported until a rig capture places
// each of them.
//
// eid→family is taken from EFFECT_BASES / the catalog familyByEffectId, NOT from
// the cols→name `blockColsMap` (whose Vol/Pan@10 / PEQ@26 entries are the OLD
// Input/Output cols mislabel — cols 10 is Input(37), cols 26 is Output(42)).

/** Per-family body geometry (word15 cols × word16 rows), keyed by BASE grid effect
 *  id, from real decoded FM3 preset bodies (RAW chain walk: word15/word16 at the
 *  record, TRUE eid from the offset-12 signature — NOT the mislabeled blockColsMap
 *  name). The 25 template families are derived from the harvested templates (so a
 *  catalog-built block is byte-size-identical to the clone); the extra three are
 *  read from FM3 presets beyond the 10 fixtures, each cross-checked to reproduce the
 *  25-family ground truth first (FORGEFXMID-40).
 *
 * HARVESTED-EXTRA (base eid : cols×rows : source presets):
 *   - PEQ       54 : 33×4  fixtures/preset-79 + preset418{max,nomod,src}; catalog stride 33
 *                          + FM3 defs 33 all agree, rows 4 from the real body.
 *   - Vol/Pan  102 : 15×4  preset-55 (a 14×4 variant appears in preset-96/tones — a
 *                          firmware/param-count difference); 15 matches the catalog
 *                          param count (VOLUME 15 params, paramId 0..14), so a
 *                          catalog-filled block needs cols 15. rows 4 from the body.
 *   - Synth    130 : 42×4  preset418{max,nomod,src}; catalog stride 42 agrees, rows 4
 *                          from the body. NB eid>127 → the 7-bit self-describe walk
 *                          never reached it, so SYNTH params carry NO defaultRaw and
 *                          its cataloged slots fill 0 (mapped IR params overwrite).
 *
 * Families STILL absent from every available preset (no authoritative geometry →
 * intentionally NOT here, never guessed): Formant 98, Mixer 126, Megatap 138,
 * Ten-Tap 158, Resonator 162, Looper 166, Multiplexer 191. They need a rig capture
 * (a preset that places each) to finish. */
export const FM3_BLOCK_GEOMETRY: Readonly<Record<number, { cols: number; rows: number }>> = {
  ...Object.fromEntries(
    Object.entries(FM3_BLOCK_TEMPLATES).map(([b, t]) => [Number(b), { cols: t.cols, rows: t.rows }]),
  ),
  54: { cols: 33, rows: 4 }, // PEQ
  102: { cols: 15, rows: 4 }, // Vol/Pan
  130: { cols: 42, rows: 4 }, // Synth (eid>127: no defaultRaw)
};

/**
 * Per-family body geometry for FM9 (0x12) + Axe-Fx III (0x10), keyed by BASE grid
 * effect id — derived straight from the harvested templates (word15×word16 of the
 * real record byte slice), so a catalog-built block is byte-size-identical to the
 * clone. Both devices' geometry comes from the single community "Devs Gift Of
 * Tone" preset each carries (test/gen3/{fm9,axe-fx-iii}/fixtures/devs-gift-of-tone
 * .syx), which places the SAME 9 families:
 *
 *   base : FM9 cols×rows / III cols×rows   (family; catalog stride note)
 *   37 Input   :  9×4 /  9×4   (INPUT;   catalog stride 10 — body cols is authoritative)
 *   42 Output  : 26×4 / 26×4   (OUTPUT;  matches catalog stride 26)
 *   54 PEQ     : 33×4 / 33×4   (PEQ;     matches catalog stride 33)
 *   58 Amp     : 145×4 / 140×4 (DISTORT; = the calibrated ampChannelStride 0x122/0x118,
 *                               independent confirmation; catalog stride 147/142)
 *   62 Cab     : 85×4 / 85×4   (CABINET; catalog stride 106 — body cols authoritative)
 *   70 Delay   : 87×4 / 84×4   (DELAY;   catalog stride 90/89 — body cols authoritative)
 *   94 Wah     : 25×4 / 25×4   (WAH;     matches catalog stride 25)
 *  102 Vol/Pan : 12×4 / 12×4   (VOLUME;  catalog stride 15 — body cols authoritative)
 *  118 Drive   : 40×4 / 40×4   (FUZZ;    catalog stride 43/44 — body cols authoritative)
 *
 * The cols<catalog-stride families are NOT a mis-read: Output/PEQ/Wah match the
 * catalog exactly and the amp cols equals the independently-calibrated per-channel
 * ampChannelStride, both pinning the read offset. The excess catalog paramIds are
 * simply not physical body slots on this firmware. Because geometry is taken from
 * the template byte slice (not the catalog), the record byte size is exact.
 *
 * Families NO available FM9/III preset places (everything except the 9 above —
 * Comp, GEQ, Reverb, MultiTap, Chorus, Flanger, Rotary, Phaser, Formant, Tremolo,
 * Pitch, Filter, Enhancer, Mixer, Synth, Megatap, Gate, RingMod, MultiComp,
 * Ten-Tap, Resonator, Looper, Plex Delay, Send, Return, Multiplexer) carry NO
 * geometry and stay skipped+reported until a rig capture places each — never
 * fabricated (the FORGEFXMID-40 rigor rule). */
export const FM9_BLOCK_GEOMETRY: Readonly<Record<number, { cols: number; rows: number }>> =
  Object.fromEntries(
    Object.entries(FM9_BLOCK_TEMPLATES).map(([b, t]) => [Number(b), { cols: t.cols, rows: t.rows }]),
  );

export const AXE3_BLOCK_GEOMETRY: Readonly<Record<number, { cols: number; rows: number }>> =
  Object.fromEntries(
    Object.entries(AXE3_BLOCK_TEMPLATES).map(([b, t]) => [Number(b), { cols: t.cols, rows: t.rows }]),
  );

export interface CatalogBlockRecord {
  bytes: Uint8Array;
  cols: number;
  rows: number;
}

/**
 * Build a fresh block record for base grid effect id `base` from the catalog:
 * geometry from `geometry` (the per-model geometry table), every cataloged param
 * slot filled with its `defaultRaw` across all channels, uncataloged slots 0,
 * header words 15/16 set. Returns null when no authoritative geometry exists for
 * `base` (the untemplated families — never fabricated). Type + IR params are
 * overlaid afterwards exactly as for a cloned template (`overlayBlock`); the
 * caller writes the eid signature.
 *
 * Params are written with `writeBlockParam` (the proven read/write primitive), so
 * a record placed at `offset` with its signature at `offset-12` reads its defaults
 * back byte-exact through `readBlockParams` (see preset-synth-catalog.test.ts).
 */
export function buildCatalogBlock(
  base: number,
  geometry: Readonly<Record<number, { cols: number; rows: number }>>,
  layout: Gen3BodyLayout,
  tables: Gen3BlockParamTables,
): CatalogBlockRecord | null {
  const g = geometry[base];
  if (!g) return null;
  const recSize = (BLOCK_HEADER_WORDS + g.cols * g.rows) * 2;
  // Scratch buffer with a HEADER_PRELUDE_GAP-byte prefix so writeBlockParam's
  // `header = blockOffset - gap` lands the param region inside the record.
  const buf = new Uint8Array(HEADER_PRELUDE_GAP + recSize);
  const blockOffset = HEADER_PRELUDE_GAP;
  // header word15 = cols, word16 = rows (record-relative bytes 30 / 32).
  buf[blockOffset + 30] = g.cols & 0xff;
  buf[blockOffset + 31] = (g.cols >> 8) & 0xff;
  buf[blockOffset + 32] = g.rows & 0xff;
  buf[blockOffset + 33] = (g.rows >> 8) & 0xff;

  const family = tables.familyByEffectId[String(base)];
  const catalog = family ? (tables.paramsByFamily[family] ?? []) : [];
  const ranges = (family ? tables.ranges[family] : undefined) ?? {};
  const channels = family === layout.ampFamily ? layout.ampChannels : 1;
  for (const p of catalog) {
    const dr = (ranges[p.paramId] as { defaultRaw?: number } | undefined)?.defaultRaw;
    if (dr == null) continue;
    for (let ch = 0; ch < channels; ch++) {
      try {
        writeBlockParam(buf, blockOffset - HEADER_PRELUDE_GAP, layout, p.paramId, ch, dr);
      } catch {
        // param slot beyond this record's geometry — skip (uncataloged/out-of-range)
      }
    }
  }
  return { bytes: buf.subarray(blockOffset, blockOffset + recSize), cols: g.cols, rows: g.rows };
}

/** Default scaffold (prelude + trailing) from the generated tables for `modelId`
 *  (used when no dump is supplied). `modelId` is REQUIRED: the old FM3 default is
 *  gone (W-CORE C2/R11), so a caller must name the device it is scaffolding. */
export function defaultScaffold(modelId: number): { prelude: Uint8Array; trailing: Uint8Array } {
  const model = getSynthModel(modelId);
  return {
    prelude: Uint8Array.from(model.scaffoldPrelude),
    trailing: Uint8Array.from(model.scaffoldTrailing),
  };
}

/** Size (bytes) of the model's FIXED trailing region — everything after the block
 *  chain. Measured per model (FM3/III 3832, FM9 736), never derived from a block list. */
export function scaffoldTrailingSize(modelId: number): number {
  return getSynthModel(modelId).scaffoldTrailing.length;
}

/**
 * The full bundled default scaffold `.syx` dump bytes (a clean preset) for
 * `modelId` (0x10/0x11/0x12; defaults to FM3). Pass to
 * `authorGen3PresetFromIRFull` to synthesize a preset with NO caller-supplied
 * base — its raw-patch header + SysEx framing are carried, while its scene names,
 * grid and entire block chain are replaced from the IR.
 */
export function defaultScaffoldSyx(modelId: number): Uint8Array {
  return Uint8Array.from(getSynthModel(modelId).scaffoldSyx);
}
