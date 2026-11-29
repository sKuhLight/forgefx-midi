/**
 * Gen-3 live grid-layout facade (fn=0x01 sub=0x2E).
 *
 * The 0x2E contract lives in `src/gen3/common/statusRecord.ts`; this suite
 * pins the legacy facade to it:
 *
 * 1. `buildRequestGridLayout` is byte-exact to the FM9-Edit request captured on
 *    hardware (`fm9-receive-preset-from-device-harp-2026-06-04`) and is the
 *    SAME frame as `telemetry.buildCpuPoll` (defect D-13: one poll, one author).
 * 2. `parseGen3GridLayout` is length-driven over the `+0x130` u32 cell array
 *    (defect D-14). The old fixed-wire-offset 361/366 bit-field decode and its
 *    synthetic bit-packed frames are gone: they asserted the bug. The canonical
 *    decode is covered against real FM3 replies in
 *    `test/gen3/common/status-record.test.ts`.
 * 3. PACKAGE 12: the 48-cell helper is FM3-only (the old `FM9` default was a
 *    mislabel), and the facade marks FM9/III cells unvalidated (FM9 contested,
 *    III unknown). Only the FM3 cell-fit is physical evidence.
 */
import {
  buildRequestGridLayout,
  parseGen3GridLayout,
  parseGen3StatusRecord,
  AXE_FX_III_MODEL_ID,
  STATUS_RECORD_CELLS_OFFSET,
} from '../../../src/gen3/axe-fx-iii/index.js';
import { buildCpuPoll } from '../../../src/gen3/axe-fx-iii/telemetry.js';
import { fractalChecksum } from '../../../src/shared/checksum.js';
import { encodeSeptetStream } from '../../../src/shared/septetStream.js';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function hexStr(bytes: readonly number[]): string {
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ');
}
function parseHex(s: string): number[] {
  return s.trim().split(/\s+/).map((h) => parseInt(h, 16));
}

const III = 0x10;
const FM3 = 0x11;
const FM9 = 0x12;

/**
 * Wrap a payload in a well-formed reply frame. PACKAGE 12: the default model is
 * the FM3 (0x11), the only model whose 48-cell / 496-byte record and low-u16
 * cell layout are physical-validated. The old default labelled this 48-cell
 * payload `FM9`, which contradicts the FM9's documented 640-byte / 84-cell
 * `0x2E` record.
 */
function statusFrame(payload: Uint8Array, model = FM3): number[] {
  const body = [
    0xf0, 0x00, 0x01, 0x74, model, 0x01,
    0x2e, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00,
    payload.length & 0x7f, (payload.length >> 7) & 0x7f,
    ...encodeSeptetStream(payload),
  ];
  return [...body, fractalChecksum(body), 0xf7];
}

const cases: Array<() => void> = [];

// 1. Request byte-exact (FM9), captured on hardware, and identical to the
//    CPU poll built by the telemetry module.
cases.push(() => {
  const expected = 'f0 00 01 74 12 01 2e 00 00 00 00 00 00 00 00 00 00 00 00 00 00 38 f7';
  const got = buildRequestGridLayout(FM9);
  assert(got.length === 23, `grid request must be 23 bytes, got ${got.length}`);
  assert(
    hexStr(got) === hexStr(parseHex(expected)),
    `grid request mismatch:\n  exp ${expected}\n  got ${hexStr(got)}`,
  );
  assert(
    hexStr(buildCpuPoll(FM9)) === hexStr(got),
    'telemetry.buildCpuPoll must emit the same 0x2E poll (D-13)',
  );
});

// 2. Request for III (different model byte → different checksum, still 23 bytes).
cases.push(() => {
  const got = buildRequestGridLayout(AXE_FX_III_MODEL_ID);
  assert(got.length === 23, 'III grid request must be 23 bytes');
  assert(got[4] === AXE_FX_III_MODEL_ID, 'III grid request model byte');
  assert(got[5] === 0x01 && got[6] === 0x2e, 'III grid request fn/sub');
});

// 3. Cells come from payload +0x130 (low u16 = effectId), not a bit region, and
//    the model byte is taken from the frame when the caller omits it.
cases.push(() => {
  const payload = new Uint8Array(STATUS_RECORD_CELLS_OFFSET + 48 * 4); // 496 bytes / 48 cells
  const view = new DataView(payload.buffer);
  view.setFloat32(0x0c, 12.5, true);
  view.setUint32(STATUS_RECORD_CELLS_OFFSET + 1 * 4, 37, true); // col 0, row 1 (4 rows)
  view.setUint32(STATUS_RECORD_CELLS_OFFSET + 5 * 4, 46, true); // col 1, row 1
  view.setUint32(STATUS_RECORD_CELLS_OFFSET + 9 * 4, 0x400 + 2, true); // col 2, row 1 -> shunt 2
  const frame = statusFrame(payload, 0x11);

  const cells = parseGen3GridLayout(frame); // model inferred from byte 4
  assert(cells.length === 3, `expected 3 placed cells, got ${cells.length}`);
  const input = cells.find((c) => c.effectId === 37)!;
  assert(input !== undefined && !input.isShunt, 'col0row1 should be Input (37)');
  assert(input.row === 1 && input.col === 0, 'Input at row 1, col 0');
  const comp = cells.find((c) => c.effectId === 46)!;
  assert(comp.row === 1 && comp.col === 1, 'Comp at row 1, col 1');
  const shunt = cells.find((c) => c.isShunt)!;
  assert(shunt.shuntIndex === 2 && shunt.effectId === undefined, 'col2row1 should be shunt #2');
  assert(shunt.cableInputMask === undefined, 'no cable mask is invented by this decode');
  assert(parseGen3StatusRecord(frame).cpuPercent === 12.5, 'CPU f32 @ +0x0C');
});

// 4. Empty cells are omitted (a zero cell word is not a block).
cases.push(() => {
  const payload = new Uint8Array(STATUS_RECORD_CELLS_OFFSET + 48 * 4);
  const cells = parseGen3GridLayout(statusFrame(payload, 0x11));
  assert(cells.length === 0, 'an empty grid yields zero cells');
});

// 5. PACKAGE 12: the facade surfaces the per-model cell-format evidence. A
//    640-byte / 84-cell payload parses for FM9 and III, but the low-u16 cell
//    reading is NOT validated on either (FM9 contested, III unknown).
cases.push(() => {
  const payload = new Uint8Array(STATUS_RECORD_CELLS_OFFSET + 84 * 4);
  const view = new DataView(payload.buffer);
  view.setUint32(STATUS_RECORD_CELLS_OFFSET + 19 * 4, 58, true); // col 3, row 1

  const fm9 = parseGen3StatusRecord(statusFrame(payload, FM9));
  assert(fm9.cellsValidated === false, 'FM9 cells must not be presented as validated');
  assert(fm9.cellFormat.status === 'contested', `FM9 cell format is ${fm9.cellFormat.status}`);

  const iii = parseGen3StatusRecord(statusFrame(payload, III));
  assert(iii.cellsValidated === false, 'III cells must not be presented as validated');
  assert(iii.cellFormat.status === 'unknown', `III cell format is ${iii.cellFormat.status}`);

  // The FM3-sized record (the fixture geometry) IS the validated case.
  const fm3 = parseGen3StatusRecord(statusFrame(new Uint8Array(STATUS_RECORD_CELLS_OFFSET + 48 * 4), FM3));
  assert(fm3.cellsValidated === true, 'FM3 cells are the validated layout');
});

// 6. Too-short / malformed frame throws (no silent partial decode).
cases.push(() => {
  let threw = false;
  try {
    parseGen3GridLayout([0xf0, 0x00, 0x01, 0xf7], FM9);
  } catch {
    threw = true;
  }
  assert(threw, 'a frame too short for the grid region must throw');
});

export function runGen3GridLayoutTests(): void {
  for (const c of cases) c();
}
export const GEN3_GRIDLAYOUT_CASE_COUNT = cases.length;
