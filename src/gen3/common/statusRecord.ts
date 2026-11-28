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
 * the Axe-Fx III and FM9. Each cell word's LOW u16 is the effect id; a shunt is
 * `0x400 + shuntIndex` (`func:0x01/sub:0x2F`, whose reply payload is
 * byte-identical to this cell array). Everything above the low u16 is
 * undecoded — this codec therefore reports the raw `cellWord` and does NOT
 * invent a cable bitmask (audit defect D-14: the old parser read raw wire bytes
 * at fixed offsets 361/366 with a per-model bit layout and ignored both the
 * declared length and the cell array).
 *
 * The same poll was previously built by two modules
 * (`telemetry.buildCpuPoll` and `gridLayout.buildRequestGridLayout`, D-13);
 * both now delegate here, and `telemetry.parseCpuPercent` reads the same
 * `+0x0C` f32 this module decodes.
 *
 * Pure code, browser-safe, transport-independent.
 */

import { buildFunc1Request, parseFunc1Reply, func1StatusName } from './container.js';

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

/** Grid geometry per model byte, in cells of the status record. */
const STATUS_RECORD_GEOMETRY: Readonly<Record<number, { rows: number; cols: number }>> = Object.freeze({
  0x10: { rows: 6, cols: 14 }, // Axe-Fx III
  0x11: { rows: 4, cols: 12 }, // FM3
  0x12: { rows: 6, cols: 14 }, // FM9
});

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
}

/**
 * Build the `sub 0x2E` status/grid poll: 23 bytes, no payload. Byte-identical
 * to the FM9-Edit request captured on hardware.
 */
export function buildStatusRecordPoll(model: number): number[] {
  return buildFunc1Request({ model, subOp: STATUS_RECORD_SUB_OP });
}

function readName(payload: Uint8Array, offset: number): string {
  let out = '';
  for (let i = 0; i < STATUS_RECORD_NAME_BYTES; i++) {
    const byte = payload[offset + i] ?? 0;
    if (byte === 0) break;
    out += String.fromCharCode(byte);
  }
  return out.trimEnd();
}

function geometryFor(model: number, cellCount: number, what: string): { rows: number; cols: number } {
  const known = STATUS_RECORD_GEOMETRY[model];
  if (known !== undefined) {
    if (known.rows * known.cols !== cellCount) {
      throw new Error(
        `${what}: model 0x${model.toString(16)} declares a ${known.rows}x${known.cols} grid ` +
          `(${known.rows * known.cols} cells) but the payload carries ${cellCount} cells`,
      );
    }
    return known;
  }
  if (cellCount % 14 === 0) return { rows: cellCount / 14, cols: 14 };
  if (cellCount % 12 === 0) return { rows: cellCount / 12, cols: 12 };
  throw new Error(`${what}: cannot infer a grid geometry for ${cellCount} cells (model 0x${model.toString(16)})`);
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
): Gen3StatusRecord {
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
