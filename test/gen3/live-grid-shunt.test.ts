/**
 * A live-grid shunt must carry the SAME `effect_id` as the
 * dump grid.
 *
 * The dump grid (`presetBody.parseGrid`) reserves `effect_id > 1000` for
 * shunts and names them `Shunt <effect_id - 1023>` (ForgeFX docs/preset-grid-codec.md).
 * `liveGridView` emitted the raw sequential `shuntIndex` in `effect_id`, so a
 * consumer keying shunts by `effect_id` mismatched across the two views.
 *
 * UPDATED for audit defect D-14: the live frame used to be built as the old
 * hardcoded bit-packed "grid region" (wire byte 361 / bit 46), which is exactly
 * the decode the catalogue rejects. The cells come from the status-record
 * payload at `+0x130` as column-major u32 words (low u16 = effectId, shunt =
 * `0x400 + index`) — the frame below is now built that way. The assertion
 * intent (shunt effect_id = 1023 + index) is unchanged.
 */
import { liveGridView } from '../../src/devices/gen3/reader.js';
import { fractalChecksum } from '../../src/shared/checksum.js';
import { encodeSeptetStream } from '../../src/shared/septetStream.js';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`live-grid-shunt: ${msg}`);
}

const FM9 = 0x12;
/** 640-byte status payload → 84 cells (14 x 6) on the III/FM9. */
const PAYLOAD_BYTES = 640;
const CELLS_OFFSET = 0x130;

/** Build a sub=0x2E status reply whose cell array holds `cells`. */
function buildFrame(cells: { index: number; word: number }[]): number[] {
  const payload = new Uint8Array(PAYLOAD_BYTES);
  const view = new DataView(payload.buffer);
  view.setFloat32(0x0c, 10, true); // CPU, a valid record field
  for (const cell of cells) view.setUint32(CELLS_OFFSET + cell.index * 4, cell.word, true);
  const body = [
    0xf0, 0x00, 0x01, 0x74, FM9, 0x01,
    0x2e, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    PAYLOAD_BYTES & 0x7f, PAYLOAD_BYTES >> 7,
    ...encodeSeptetStream(payload),
  ];
  return [...body, fractalChecksum(body), 0xf7];
}

export const LIVE_GRID_SHUNT_CASE_COUNT = 3;

export function runLiveGridShuntTests(): void {
  const frame = buildFrame([
    { index: 0, word: 58 }, // col 0, row 0 — Amp
    { index: 1, word: 0x400 + 3 }, // col 0, row 1 — shunt #3
  ]);
  const cells = liveGridView(frame, FM9);

  const amp = cells.find((c) => !c.is_shunt);
  assert(amp?.effect_id === 58, `real block effect_id preserved; got ${JSON.stringify(amp)}`);

  const shunt = cells.find((c) => c.is_shunt);
  assert(shunt !== undefined, 'shunt cell missing from the live grid view');
  assert(
    shunt!.effect_id === 1026,
    `live shunt effect_id must use the dump convention 1023 + index (index 3 → 1026); got ${shunt!.effect_id}`,
  );
  assert(
    shunt!.effect_id - 1023 === 3 && shunt!.name === 'Shunt 3',
    `live shunt must name/ID as 'Shunt 3'; got ${JSON.stringify(shunt)}`,
  );
}
