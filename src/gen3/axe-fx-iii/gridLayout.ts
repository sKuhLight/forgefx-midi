/**
 * Gen-3 LIVE status / grid read (fn=0x01 sub=0x2E).
 *
 * The modern-Fractal editors read a preset's CPU load, names and routing grid
 * live by sending `F0 00 01 74 <model> 01 2E 00 …` (23 bytes, no payload). The
 * reply is ONE status record whose tail carries the grid cells — there is no
 * separate bit-packed "grid region" on the wire (audit defect D-14).
 *
 * This module is the legacy-facing surface. The contract lives in exactly one
 * place, `gen3/common/statusRecord.ts`:
 *
 *   - `buildRequestGridLayout` delegates to `buildStatusRecordPoll` (it used to
 *     be a second, byte-identical author of the same poll — D-13).
 *   - `parseGen3GridLayout` delegates to the length-driven `parseStatusRecord`
 *     cell decode: cells are u32 words at payload `+0x130`, column-major, low
 *     u16 = effectId, `0x400 + index` = shunt; the cell count comes from the
 *     declared `len` (496-byte / 48-cell FM3 record, 640-byte / 84-cell
 *     III+FM9 record).
 *
 * EVIDENCE — the cell-word layout is NOT equally trusted across models:
 *   - FM3 (0x11): **validated**. Three real 590-byte FM3 sub=0x2E replies
 *     (`test/gen3/fm3/fixtures/telemetry.expected.json`, `cpu-poll`) decode to
 *     the known 12-block chain with low-u16 effect ids.
 *   - FM9 (0x12): **contested**. A 10-response capture was previously decoded
 *     as a 14x6 bit-packed region; no FM9 0x2E capture in this repository can
 *     reconcile the two readings. The decode below applies the FM3 layout and
 *     flags `cellsValidated: false`.
 *   - Axe-Fx III (0x10): **unknown**. Never captured; the 640-byte/84-cell
 *     length is documented, the cell layout is an FM3 analogy.
 *
 * `parseGen3StatusRecord` / `statusCellFormatFor` expose this evidence so a
 * caller cannot present an FM9/III grid as physically validated. The FM9/III
 * geometry itself (6x14) is documented in `crossdevice/DEVICE-PROFILES.md`.
 * Circular import is impossible: the canonical codec has no dependency on this
 * module.
 */
import {
  STATUS_RECORD_CELLS_OFFSET,
  STATUS_RECORD_CPU_OFFSET,
  STATUS_RECORD_PAYLOAD_BYTES,
  STATUS_RECORD_SCENE_COUNT,
  STATUS_RECORD_SCENE_NAMES_OFFSET,
  STATUS_RECORD_SHUNT_BASE,
  STATUS_RECORD_SUB_OP,
  buildStatusRecordPoll,
  parseStatusRecord,
  parseStatusRecordCells,
  statusCellFormatFor,
  isStatusCellLayoutVerified,
  type Gen3StatusRecord,
  type Gen3StatusRecordCell,
  type Gen3StatusCellFormatEvidence,
  type Gen3StatusCellFormatStatus,
} from '../common/statusRecord.js';

/** fn=0x01 sub-action: read the live status/grid record. */
export const SUB_ACTION_GRID_LAYOUT = STATUS_RECORD_SUB_OP;

/** Grid columns on the III/FM9; the FM3 record carries 12. */
export const GRID_COLS = 14;

export {
  STATUS_RECORD_CELLS_OFFSET,
  STATUS_RECORD_CPU_OFFSET,
  STATUS_RECORD_PAYLOAD_BYTES,
  STATUS_RECORD_SCENE_COUNT,
  STATUS_RECORD_SCENE_NAMES_OFFSET,
  STATUS_RECORD_SHUNT_BASE,
  statusCellFormatFor,
  isStatusCellLayoutVerified,
};
export type { Gen3StatusCellFormatEvidence, Gen3StatusCellFormatStatus };

/**
 * One occupied grid cell from a live sub=0x2E decode.
 *
 * `cableInputMask` is deliberately NOT populated: the catalogued cell word
 * carries only the effect id (low u16) and the shunt marker. The previous
 * per-model bit-field reading produced plausible-looking cable masks from the
 * wrong bytes; do not resurrect it without a capture.
 */
export type Gen3GridLayoutCell = Gen3StatusRecordCell;

/**
 * Build the status/grid poll: `F0 00 01 74 <model> 01 2E 00 00*13 <cks> F7`
 * (23 bytes), byte-exact to the FM9-Edit request captured on hardware.
 *
 * Delegates to {@link buildStatusRecordPoll}, so the C6 emit-side topology gate
 * applies: a linear-topology model (VP4 0x14, AM4 0x15) throws
 * `NoGridTopologyError` instead of emitting a grid poll.
 */
export function buildRequestGridLayout(
  modelByte: number,
): number[] {
  return buildStatusRecordPoll(modelByte);
}

/**
 * Decode the live routing grid from a sub=0x2E response frame (full SysEx,
 * `F0`..`F7`). Returns only the OCCUPIED cells (real blocks + shunts); empty
 * cells are omitted.
 *
 * `modelByte` is optional — omitted, the model byte is read from the frame
 * (the previous `0x10` default silently mis-sized an FM3 record). A frame that
 * is not a complete, checksummed status reply, or whose declared length does
 * not match its model's grid geometry, throws.
 */
export function parseGen3GridLayout(
  frame: readonly number[],
  modelByte?: number,
): Gen3GridLayoutCell[] {
  return parseStatusRecordCells(frame, modelByte, 'parseGen3GridLayout');
}

/**
 * Decode the whole status record (CPU @ +0x0C, names, cells) from a sub=0x2E
 * response. This is the read `telemetry.parseCpuPercent` takes its f32 from.
 */
export function parseGen3StatusRecord(
  frame: readonly number[],
  modelByte?: number,
): Gen3StatusRecord {
  return parseStatusRecord(frame, modelByte, 'parseGen3StatusRecord');
}
