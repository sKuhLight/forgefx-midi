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
 * EVIDENCE: the FM3 layout is byte-validated against three real FM3 sub=0x2E
 * replies (`test/gen3/fm3/fixtures/telemetry.expected.json`, `cpu-poll`); the
 * III/FM9 geometry is documented in `crossdevice/DEVICE-PROFILES.md` and
 * decoded length-driven (no FM9/III capture is shipped in this repo's
 * fixtures). Circular import is impossible: the canonical codec has no
 * dependency on this module.
 */
import { AXE_FX_III_MODEL_ID } from './setParam.js';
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
  type Gen3StatusRecord,
  type Gen3StatusRecordCell,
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
};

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
 */
export function buildRequestGridLayout(
  modelByte: number = AXE_FX_III_MODEL_ID,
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
