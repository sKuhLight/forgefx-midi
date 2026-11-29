/**
 * Gen-3 `fn 0x01 sub 0x2E` STATUS RECORD — the ONE codec for the poll and for
 * the reply's status/grid payload.
 *
 * Canonical contract (`gen3-protocol-spec.json` v2.0.0, `func:0x01/sub:0x2E`):
 *
 *   request  F0 00 01 74 <model> 01 2E 00 | 13 x 00 | cs F7     (23 bytes)
 *   reply    F0 00 01 74 <model> 01 | sub:2x7 | eid | pid | value:5x7 |
 *            status:2x7 | len:2x7 | payload:ceil(len*8/7) septets | cs F7
 *
 * The reply payload is a raw status record, `len` is model-dependent, and the
 * fields are:
 *
 *   +0x00  u32   preset number
 *   +0x04  u32   edited flag
 *   +0x08  u32   scene index
 *   +0x0C  f32   CPU load percent
 *   +0x10  name[32]        preset name (NUL/space padded)
 *   +0x30  name[8][32]     scene names
 *   +0x130 cells[N] u32    grid cells, column-major
 *
 * `N` is LENGTH-DERIVED: `(len - 0x130) / 4`. The catalogue's two variants are
 * 496 payload bytes / 48 cells on the FM3 and 640 payload bytes / 84 cells on
 * the Axe-Fx III and FM9.
 *
 * ── Topology is the registry's (C6) ──────────────────────────────────────
 * The grid geometry and the cell-encoding confidence are NOT restated here.
 * `geometryFor` reads `deviceProfile(model).topology` (W-CORE C1/C6) and:
 *
 *   - `kind: 'grid'`  → the profile's `rows`/`cols` must equal the declared
 *                       cell count, or the frame is rejected;
 *   - `kind: 'linear'` (VP4 0x14, AM4 0x15) → `NoGridTopologyError`. Those
 *     devices have a serial chain, not a grid, so a `sub 0x2E` status record is
 *     meaningless. Before C6 the length-inference branch gave them a
 *     plausible-looking ghost grid (e.g. 48 cells → 4x12 "rows").
 *   - an unregistered model byte → `UnsupportedModelError` (no fallback).
 *
 * `cellEncoding` (registry `topology.cellEncoding`) is surfaced unchanged on
 * every record: FM3 `validated`, FM9 `contested`, III `unknown`. A consumer can
 * therefore never mistake the raw decode for device truth; the richer
 * `cellFormat` evidence object carries the note + closing artifact.
 *
 * ── Cell-word format evidence (READ THIS BEFORE TRUSTING `cells`) ─────────
 * The decode below reads each cell as a 32-bit LE word whose LOW u16 is the
 * effect id and whose shunt is `0x400 + shuntIndex`. That layout is
 * **physical-device-validated ONLY on the FM3** (three frozen 590-byte
 * `sub 0x2E` replies). It is NOT validated for FM9 or the III:
 *
 *   - **FM9 (0x12): CONTESTED.** A 10-response FM9 capture was previously
 *     decoded as a 14x6 BIT-PACKED region (`bits 0-7 = (eid|shuntIndex)<<1`,
 *     `8-15 = type 0x08`, `16-23 = cable mask`, region byte 361 / base bit 46).
 *     The branch's low-u16 reading and that capture-derived reading cannot both
 *     be right, and no FM9 `0x2E` capture exists in this repository to
 *     re-decode with both parsers. Applying the FM3 layout to FM9 therefore
 *     yields a *plausible-looking, unverified* grid.
 *   - **Axe-Fx III (0x10): UNKNOWN.** No III `0x2E` reply was ever captured;
 *     the low-u16 layout is an analogy from the FM3.
 *
 * Every record carries `cellFormat` / `cellEncoding` / `cellsValidated` so a
 * consumer cannot mistake the raw decode for device truth. `cellsValidated` is
 * `true` only on the FM3. The closing artifact for FM9/III is one empty-target
 * `0x2E` capture decoded under both layouts (see `statusCellFormatFor`).
 *
 * Everything above the low u16 is undecoded — this codec therefore reports the
 * raw `cellWord` and does NOT invent a cable bitmask (audit defect D-14: the
 * old parser read raw wire bytes at fixed offsets 361/366 with a per-model bit
 * layout and ignored both the declared length and the cell array).
 *
 * The same poll was previously built by two modules
 * (`telemetry.buildCpuPoll` and `gridLayout.buildRequestGridLayout`, D-13);
 * both now delegate here, and `telemetry.parseCpuPercent` reads the same
 * `+0x0C` f32 this module decodes.
 *
 * Pure code, browser-safe, transport-independent.
 */

import { deviceProfile, profileByModelByte } from '../../core/protocol/registry/index.js';
import type { GridTopology } from '../../core/protocol/registry/index.js';
import { buildFunc1Request, parseFunc1Reply, func1StatusName } from './container.js';
import { GEN3_NAME_FIELD_BYTES, decodeGen3NameField } from './nameField.js';

/** Logical sub-op of the status/grid record read. */
export const STATUS_RECORD_SUB_OP = 0x2e;

export const STATUS_RECORD_PRESET_NUMBER_OFFSET = 0x00;
export const STATUS_RECORD_EDITED_FLAG_OFFSET = 0x04;
export const STATUS_RECORD_SCENE_NUMBER_OFFSET = 0x08;
export const STATUS_RECORD_CPU_OFFSET = 0x0c;
export const STATUS_RECORD_PRESET_NAME_OFFSET = 0x10;
export const STATUS_RECORD_SCENE_NAMES_OFFSET = 0x30;
export const STATUS_RECORD_CELLS_OFFSET = 0x130;
export const STATUS_RECORD_NAME_BYTES = 32;
export const STATUS_RECORD_SCENE_COUNT = 8;

/** Cell word where a shunt's id starts: `0x400 + shuntIndex` (sub 0x2F contract). */
export const STATUS_RECORD_SHUNT_BASE = 0x400;

/** Payload byte counts the catalogue records per model. */
export const STATUS_RECORD_PAYLOAD_BYTES = Object.freeze({
  fm3: 496,
  fm9: 640,
  iii: 640,
});

/**
 * How far a model's `0x2E` cell-word layout is trusted. The vocabulary is the
 * registry's `topology.cellEncoding.state` (W-CORE C6) — one vocabulary, so a
 * record and the profile cannot disagree. `unknown` means "no artifact decides
 * it" (III: the FM3 layout is an analogy); `contested` means a competing
 * reading exists (FM9: the round-1 bit-packed capture decode).
 */
export type Gen3StatusCellFormatStatus = 'validated' | 'contested' | 'unknown';

/** Per-model evidence for the low-u16 cell decode (see the module header). */
export interface Gen3StatusCellFormatEvidence {
  /** The only layout this codec decodes. */
  readonly format: 'u32-low-u16-eid';
  readonly status: Gen3StatusCellFormatStatus;
  /** True only when a physical capture of THIS model validated the layout. */
  readonly hardwareValidated: boolean;
  /** One-line evidence statement, suitable for reports/logs. */
  readonly evidence: string;
  readonly note: string;
  /** What would close the gap (absent on the FM3). */
  readonly closingArtifact?: string;
}

const STATUS_CELL_FORMAT_BY_MODEL: Readonly<Record<number, Gen3StatusCellFormatEvidence>> = Object.freeze({
  0x11: Object.freeze({
    format: 'u32-low-u16-eid',
    status: 'validated',
    hardwareValidated: true,
    evidence: 'physical-device-validated: three frozen 590-byte FM3 sub 0x2E replies',
    note: '48-cell 4x12 record; low u16 = effectId; shunt = 0x400 + index.',
  }),
  0x12: Object.freeze({
    format: 'u32-low-u16-eid',
    status: 'contested',
    hardwareValidated: false,
    evidence: 'statically-identified analogy from the FM3 golden; conflicts with the round-1 FM9 capture decode',
    note:
      'An earlier FM9 capture decoder read a 14x6 bit-packed region (bits 0-7 = (eid|shuntIndex)<<1, ' +
      '8-15 = type 0x08, 16-23 = cable). Applying the FM3 low-u16 layout is an unverified reading, not FM9 truth.',
    closingArtifact: 'one FM9 sub 0x2E capture re-decoded with both parsers',
  }),
  0x10: Object.freeze({
    format: 'u32-low-u16-eid',
    status: 'unknown',
    hardwareValidated: false,
    evidence: 'hypothesis: no Axe-Fx III sub 0x2E capture exists',
    note: 'The 640-byte/84-cell record length is documented; the cell-word layout is an FM3 analogy.',
    closingArtifact: 'one Axe-Fx III sub 0x2E capture with a known chain + shunt + cross-row cable',
  }),
});

/**
 * The cell-format evidence of a registered gen-3 model. Throws for a model
 * outside III/FM3/FM9 — this codec has no evidence class for any other byte
 * and must not silently assume one. `status` uses the registry's
 * `topology.cellEncoding.state` vocabulary (validated / contested / unknown).
 */
export function statusCellFormatFor(model: number, what = 'statusCellFormatFor'): Gen3StatusCellFormatEvidence {
  const format = STATUS_CELL_FORMAT_BY_MODEL[model];
  if (format === undefined) {
    throw new Error(
      `${what}: no sub 0x2E cell-format evidence for model 0x${model.toString(16)} ` +
        '(registered: III 0x10, FM3 0x11, FM9 0x12)',
    );
  }
  return format;
}

/**
 * True when this model's `0x2E` cell layout was validated on physical hardware.
 * Only the FM3 (0x11) is `true` today; FM9 is contested and the III unknown.
 * Throws for an unregistered model (see {@link statusCellFormatFor}).
 */
export function isStatusCellLayoutVerified(model: number, what = 'isStatusCellLayoutVerified'): boolean {
  return statusCellFormatFor(model, what).hardwareValidated;
}

/**
 * Raised when a grid/status READ is attempted on a device whose topology has no
 * grid (`topology.kind === 'linear'`: VP4 0x14, AM4 0x15). Sourced from the
 * capability registry, not a model-byte literal — a device that gains a grid in
 * the registry automatically gains the read path.
 */
export class NoGridTopologyError extends Error {
  readonly modelByte: number;
  readonly device: string;
  readonly slots: number | undefined;
  constructor(operation: string, modelByte: number, device: string, slots?: number) {
    const hex = `0x${(modelByte & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
    super(
      `${operation}: model ${hex} (${device}) has a LINEAR topology (no grid): ` +
        `${slots ?? 'N'} serial slot${slots === 1 ? '' : 's'}, one instance each. A sub 0x2E ` +
        'status/grid record does not exist for it; refusing to invent a grid ' +
        '(registry topology.kind === \'linear\', W-CORE C6).',
    );
    this.name = 'NoGridTopologyError';
    this.modelByte = modelByte;
    this.device = device;
    this.slots = slots;
  }
}

/**
 * The registry's GRID topology for a model byte, or a throw.
 *
 *   - unregistered model byte → propagate `UnsupportedModelError` (no FM3/III fallback);
 *   - `kind: 'linear'`        → {@link NoGridTopologyError};
 *   - `kind: 'grid'`          → the profile's topology (rows/cols/cellEncoding/evidence).
 */
export function gridTopologyFor(model: number, what = 'gridTopologyFor'): GridTopology {
  const profile = deviceProfile(model);
  if (profile.topology.kind !== 'grid') {
    throw new NoGridTopologyError(what, model, profile.slug, profile.topology.slots);
  }
  return profile.topology;
}

/**
 * C6 EMIT-side gate: refuse a model whose registry topology is not a grid.
 *
 * The read/parse side has always enforced this (`parseStatusRecord` throws
 * {@link NoGridTopologyError} for a linear device). Before this gate the poll
 * BUILDERS did not: `buildStatusRecordPoll(0x14)` / `buildGridInputLevelPoll(…,
 * 0x14)` emitted a `sub 0x2E` / `sub 0x20` frame to a device the registry says
 * has no grid (VP4 0x14, AM4 0x15). On a VP4 that frame is additionally
 * misread (A1: `len == 0` read of a non-existent register), so the emit side now
 * refuses on the SAME registry fact as the parse side — unregistered bytes keep
 * `UnsupportedModelError` (no FM3/III fallback).
 *
 * @returns the validated model byte (for call chaining).
 */
export function assertGridTopologyModel(model: number, what: string): number {
  gridTopologyFor(model, what);
  return model;
}

/**
 * Non-throwing variant used by the read pre-flight: the registry profile when the
 * model has one, `undefined` for an unregistered byte (the container reports that
 * as `UnsupportedModelError`, keeping the framing error the caller's first one).
 */
function registeredProfileOrUndefined(model: number) {
  return profileByModelByte(model);
}

/** Options for {@link parseStatusRecord}. */
export interface ParseStatusRecordOptions {
  /**
   * Fail closed unless THIS model's cell layout is hardware-validated.
   * FM3 (0x11) passes; FM9 (contested) and III (unknown) throw. Use this when a
   * caller would otherwise act on effect ids read from an unverified grid.
   */
  readonly requireValidatedCells?: boolean;
}

/** One occupied grid cell of the live status record. */
export interface Gen3StatusRecordCell {
  row: number;
  col: number;
  /** Effect id for a real block (undefined for a shunt). */
  effectId?: number;
  /** True when the cell is a routing shunt / merge node. */
  isShunt: boolean;
  /** `cellWord - 0x400`, defined only for shunts. */
  shuntIndex?: number;
  /** The raw u32 cell word from `+0x130` (bits above the low u16 are undecoded). */
  cellWord: number;
  /**
   * Raw cable bitmask. NOT populated by this decode: the catalogued cell word
   * carries no cable field, so the value is absent rather than a wrong guess.
   */
  cableInputMask?: number;
}

/** The decoded status record behind the poll. */
export interface Gen3StatusRecord {
  /** Model byte the reply came from. */
  model: number;
  /** Declared payload byte count (the `len` field). */
  payloadBytes: number;
  /** u32 at `+0x00`. */
  presetNumber: number;
  /** u32 at `+0x04`. */
  editedFlag: number;
  /** u32 at `+0x08`. */
  sceneNumber: number;
  /** float32 at `+0x0C` (percent). */
  cpuPercent: number;
  /** NUL/space-trimmed preset name at `+0x10`. */
  presetName: string;
  /** NUL/space-trimmed scene names at `+0x30` (8 entries). */
  sceneNames: string[];
  /** Occupied grid cells, column-major, derived from the declared length. */
  cells: Gen3StatusRecordCell[];
  /** Evidence behind the low-u16 cell decode for THIS model. */
  cellFormat: Gen3StatusCellFormatEvidence;
  /**
   * The registry's cell-encoding confidence for this model
   * (`topology.cellEncoding`, W-CORE C6): FM3 `validated`, FM9 `contested`,
   * III `unknown`. The `state` is the single vocabulary a consumer should
   * branch on; `layout` is the profile's one-line cell-word description.
   */
  cellEncoding: {
    readonly state: Gen3StatusCellFormatStatus;
    readonly layout?: string | null;
  };
  /**
   * True only when a physical capture of this model validated the cell layout.
   * FM3 = true; FM9 (contested) and III (unknown) = false. Consumers must
   * surface `false` rather than presenting the cells as device truth.
   */
  cellsValidated: boolean;
}

/**
 * Build the `sub 0x2E` status/grid poll: 23 bytes, no payload. Byte-identical
 * to the FM9-Edit request captured on hardware.
 *
 * C6 emit-side gate: a linear-topology model (VP4 0x14, AM4 0x15) has no grid,
 * so building a grid poll throws {@link NoGridTopologyError} — the same refusal
 * `parseStatusRecord` makes. This is checked BEFORE the fn-1 container so the
 * error names the topology, not the envelope.
 */
export function buildStatusRecordPoll(model: number): number[] {
  assertGridTopologyModel(model, 'buildStatusRecordPoll');
  return buildFunc1Request({ model, subOp: STATUS_RECORD_SUB_OP });
}

function readName(payload: Uint8Array, offset: number): string {
  return decodeGen3NameField(payload, offset, GEN3_NAME_FIELD_BYTES);
}

function geometryFor(model: number, cellCount: number, what: string): { rows: number; cols: number } {
  // C6: the topology is the registry's. No length-inference branch — that is
  // what gave a linear device (VP4/AM4) a plausible ghost grid, and what let a
  // 4-row frame decode as FM3 under another model byte.
  const topology = gridTopologyFor(model, what);
  const expected = topology.rows * topology.cols;
  if (expected !== cellCount) {
    throw new Error(
      `${what}: model 0x${model.toString(16)} declares a ${topology.rows}x${topology.cols} grid ` +
        `(${expected} cells) but the payload carries ${cellCount} cells`,
    );
  }
  return { rows: topology.rows, cols: topology.cols };
}

/**
 * Decode a `sub 0x2E` reply into the full status record.
 *
 * Strict by construction: the frame must satisfy the func-1 length law
 * (`21 + ceil(len*8/7) + 2`) and checksum, the validity word must be 0, and the
 * declared payload must be large enough for the cell array. `model` is optional
 * — when omitted the model byte is read from the frame; when passed, a reply
 * from a different model is rejected.
 */
export function parseStatusRecord(
  frame: ArrayLike<number>,
  model?: number,
  what = 'parseStatusRecord',
  options: ParseStatusRecordOptions = {},
): Gen3StatusRecord {
  // C6 read-guard, BEFORE the envelope parse: a linear device (VP4 0x14 /
  // AM4 0x15) has no status record at all, so refuse on the registry's topology
  // rather than on whatever the func-1 field order would have implied. This is
  // deliberately checked against BOTH the frame's model byte and an explicitly
  // passed `model`, so neither route can reach the grid decode.
  for (const candidate of [model, frame.length > 4 ? frame[4] : undefined]) {
    if (candidate === undefined || !Number.isInteger(candidate)) continue;
    const profile = registeredProfileOrUndefined(candidate);
    if (profile !== undefined && profile.topology.kind !== 'grid') {
      throw new NoGridTopologyError(what, candidate, profile.slug, profile.topology.slots);
    }
  }
  const reply = parseFunc1Reply(frame, {
    subOp: STATUS_RECORD_SUB_OP,
    ...(model !== undefined ? { model } : {}),
  }, what);
  if (reply.status !== 0) {
    throw new Error(
      `${what}: the device declined the status read (validity ${reply.status}` +
        `${func1StatusName(reply.status) ? ` ${func1StatusName(reply.status)}` : ''})`,
    );
  }
  const payload = reply.payloadBytes;
  const payloadBytes = reply.payloadLength;
  if (payloadBytes < STATUS_RECORD_CELLS_OFFSET) {
    throw new Error(
      `${what}: declared payload ${payloadBytes} bytes is smaller than the cell array offset ` +
        `0x${STATUS_RECORD_CELLS_OFFSET.toString(16)}`,
    );
  }
  const cellBytes = payloadBytes - STATUS_RECORD_CELLS_OFFSET;
  if (cellBytes % 4 !== 0) {
    throw new Error(`${what}: cell-array byte count ${cellBytes} is not a multiple of 4`);
  }
  const cellCount = cellBytes / 4;
  if (cellCount === 0) throw new Error(`${what}: the payload carries no grid cells`);
  const geometry = geometryFor(reply.model, cellCount, what);
  const topology = gridTopologyFor(reply.model, what);
  const cellFormat = statusCellFormatFor(reply.model, what);
  if (cellFormat.status !== topology.cellEncoding.state) {
    // A drift guard, not a behaviour: the two records of the same fact must
    // agree (registry topology.cellEncoding.state vs this module's evidence).
    throw new Error(
      `${what}: model 0x${reply.model.toString(16)} cell-encoding evidence disagrees with the ` +
        `capability registry ('${cellFormat.status}' vs '${topology.cellEncoding.state}')`,
    );
  }
  if (options.requireValidatedCells === true && !cellFormat.hardwareValidated) {
    throw new Error(
      `${what}: model 0x${reply.model.toString(16)} sub 0x2E cell layout is ${cellFormat.status}, ` +
        `not hardware-validated (${cellFormat.evidence}). Refusing to return unverified effect ids; ` +
        `closing artifact: ${cellFormat.closingArtifact ?? 'n/a'}`,
    );
  }

  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const cpuPercent = view.getFloat32(STATUS_RECORD_CPU_OFFSET, true);
  if (!Number.isFinite(cpuPercent)) {
    throw new Error(`${what}: CPU value at +0x0C is not a finite float32 (${cpuPercent})`);
  }

  const sceneNames: string[] = [];
  for (let i = 0; i < STATUS_RECORD_SCENE_COUNT; i++) {
    sceneNames.push(readName(payload, STATUS_RECORD_SCENE_NAMES_OFFSET + i * STATUS_RECORD_NAME_BYTES));
  }

  const cells: Gen3StatusRecordCell[] = [];
  for (let i = 0; i < cellCount; i++) {
    const cellWord = view.getUint32(STATUS_RECORD_CELLS_OFFSET + i * 4, true);
    const id = cellWord & 0xffff;
    if (id === 0) continue; // empty cell
    const isShunt = id >= STATUS_RECORD_SHUNT_BASE;
    const row = i % geometry.rows;
    const col = Math.floor(i / geometry.rows);
    cells.push(
      isShunt
        ? { row, col, isShunt: true, shuntIndex: id - STATUS_RECORD_SHUNT_BASE, cellWord }
        : { row, col, isShunt: false, effectId: id, cellWord },
    );
  }

  return {
    model: reply.model,
    payloadBytes,
    presetNumber: view.getUint32(STATUS_RECORD_PRESET_NUMBER_OFFSET, true),
    editedFlag: view.getUint32(STATUS_RECORD_EDITED_FLAG_OFFSET, true),
    sceneNumber: view.getUint32(STATUS_RECORD_SCENE_NUMBER_OFFSET, true),
    cpuPercent,
    presetName: readName(payload, STATUS_RECORD_PRESET_NAME_OFFSET),
    sceneNames,
    cells,
    cellFormat,
    cellEncoding: {
      state: topology.cellEncoding.state,
      ...(topology.cellEncoding.layout !== undefined ? { layout: topology.cellEncoding.layout } : {}),
    },
    cellsValidated: cellFormat.hardwareValidated,
  };
}

/** The occupied grid cells of a `sub 0x2E` reply (see {@link parseStatusRecord}). */
export function parseStatusRecordCells(
  frame: ArrayLike<number>,
  model?: number,
  what = 'parseStatusRecordCells',
): Gen3StatusRecordCell[] {
  return parseStatusRecord(frame, model, what).cells;
}
