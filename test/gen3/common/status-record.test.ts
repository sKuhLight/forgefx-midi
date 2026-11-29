/**
 * Gen-3 `fn 0x01 sub 0x2E` status/grid record — canonical codec regression.
 *
 * Covers audit defects D-13 (the poll was authored twice, byte-identically) and
 * D-14 (the reply was decoded from hardcoded raw wire offsets 361/366 instead
 * of the declared septet stream and the `+0x130` u32 cell array).
 *
 * REAL-DATA GOLDEN: `test/gen3/fm3/fixtures/telemetry.expected.json`
 * (`cpu-poll` runs) holds three 590-byte FM3 sub=0x2E replies captured from a
 * real unit: 496-byte payload (48 cells), preset "yeet", scene 0 "Brilliant",
 * CPU 65.74028015136719, and a 12-block chain Input→Comp→Wah→Phaser→Delay→
 * Drive→Amp→Cab→Chorus→Delay→Reverb→Output. The decode below must reproduce
 * that grid column-major with low-u16 effect ids.
 *
 * PACKAGE 12 evidence re-marking: the low-u16 cell layout is hardware-
 * validated ONLY on the FM3. FM9 is CONTESTED (a round-1 capture decode read a
 * 14x6 bit-packed region) and the III is ASSUMED (never captured). The
 * synthetic 640-byte cases below exercise the length-driven parser but must
 * report `cellsValidated: false` for FM9/III.
 *
 * Catalogue citations: `gen3-protocol-spec.json` `func:0x01/sub:0x2E`
 * (payload map, 496/640 variants, CPU @ +0x0C, cells @ +0x130) and
 * `func:0x01/sub:0x2F` (48 x u32; low u16 = effectId; shunts `0x400 + index`;
 * byte-identical to `0x2E[+0x130..]`).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  STATUS_RECORD_CELLS_OFFSET,
  STATUS_RECORD_CPU_OFFSET,
  buildStatusRecordPoll,
  isStatusCellLayoutVerified,
  parseStatusRecord,
  parseStatusRecordCells,
  statusCellFormatFor,
} from '../../../src/gen3/common/statusRecord.js';
import { buildCpuPoll, parseCpuPercent, isCpuResponse } from '../../../src/gen3/axe-fx-iii/telemetry.js';
import { buildRequestGridLayout } from '../../../src/gen3/axe-fx-iii/gridLayout.js';
import { fractalChecksum } from '../../../src/shared/checksum.js';
import { encodeSeptetStream } from '../../../src/shared/septetStream.js';

const III = 0x10;
const FM3 = 0x11;
const FM9 = 0x12;

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fm3', 'fixtures');

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: ${a} !== expected ${e}`);
}
const parseHex = (h: string): number[] =>
  (h.replace(/\s+/g, '').match(/../g) ?? []).map((x) => parseInt(x, 16));

/** Wrap a raw status payload in a well-formed sub=0x2E reply frame. */
function statusFrame(model: number, payload: Uint8Array, subOp = 0x2e): number[] {
  const body = [
    0xf0, 0x00, 0x01, 0x74, model, 0x01,
    subOp, 0x00, // sub
    0x00, 0x00, // effect id echo
    0x00, 0x00, // param id echo
    0x00, 0x00, 0x00, 0x00, 0x00, // value
    0x00, 0x00, // status = 0
    payload.length & 0x7f, (payload.length >> 7) & 0x7f, // len
    ...encodeSeptetStream(payload),
  ];
  return [...body, fractalChecksum(body), 0xf7];
}

/** Build a synthetic status payload for `cells` cell slots. */
function makePayload(cellCount: number): { payload: Uint8Array; view: DataView } {
  const payload = new Uint8Array(STATUS_RECORD_CELLS_OFFSET + cellCount * 4);
  const view = new DataView(payload.buffer);
  view.setFloat32(STATUS_RECORD_CPU_OFFSET, 42.5, true);
  payload.set(Array.from('SYNTH').map((c) => c.charCodeAt(0)), 0x10);
  return { payload, view };
}

const cases: Array<() => void> = [];

// 1. ONE poll author: buildStatusRecordPoll is byte-identical to the captured
//    FM9-Edit request AND to both legacy builders, for every gen-3 grid model.
cases.push(() => {
  const captured = 'f0 00 01 74 12 01 2e 00 00 00 00 00 00 00 00 00 00 00 00 00 00 38 f7';
  eq(buildStatusRecordPoll(FM9), parseHex(captured), 'captured FM9 poll');
  for (const model of [III, FM3, FM9]) {
    const canonical = buildStatusRecordPoll(model);
    eq(canonical.length, 23, `poll length model 0x${model.toString(16)}`);
    eq(buildCpuPoll(model), canonical, `telemetry.buildCpuPoll delegates (0x${model.toString(16)})`);
    eq(
      buildRequestGridLayout(model),
      canonical,
      `gridLayout.buildRequestGridLayout delegates (0x${model.toString(16)})`,
    );
  }
});

// 2. REAL FM3 replies: 496-byte payload, 48 cells, 4x12 column-major grid.
cases.push(() => {
  const fixture = JSON.parse(
    readFileSync(join(FIXTURES, 'telemetry.expected.json'), 'utf8'),
  ) as { entries: Array<{ name: string; runs: Array<{ frames: string[] }> }> };
  const cpu = fixture.entries.find((e) => e.name === 'cpu-poll');
  assert(cpu !== undefined, 'cpu-poll fixture entry missing');

  let decoded = 0;
  const expectedCpu = [65.74028015136719, 65.74581146240234, 65.73789978027344];
  for (const run of cpu.runs) {
    for (const hexFrame of run.frames) {
      const frame = parseHex(hexFrame);
      if (!isCpuResponse(frame)) continue;
      const record = parseStatusRecord(frame);
      const runIndex = decoded;
      decoded += 1;

      eq(record.model, FM3, 'real reply model byte');
      eq(record.payloadBytes, 496, 'real reply declared payload');
      eq(record.presetNumber, 6, 'preset number @ +0x00');
      eq(record.editedFlag, 1, 'edited flag @ +0x04');
      eq(record.sceneNumber, 0, 'scene index @ +0x08');
      eq(record.cpuPercent, expectedCpu[runIndex], 'CPU f32 @ +0x0C');
      eq(record.cpuPercent, parseCpuPercent(frame), 'same CPU as telemetry.parseCpuPercent');
      eq(record.presetName, 'yeet', 'preset name @ +0x10');
      eq(record.sceneNames[0], 'Brilliant', 'scene 0 name @ +0x30');
      eq(record.sceneNames[7], 'Dry Cranked', 'scene 7 name @ +0x30 + 7*32');
      // PACKAGE 12: the low-u16 cell layout is hardware-validated ONLY on the FM3.
      eq(record.cellsValidated, true, 'FM3 cell layout is physical-validated');
      eq(record.cellFormat.status, 'validated', 'FM3 cell-format evidence class');
      eq(record.cellFormat.hardwareValidated, true, 'FM3 cell-format hardware flag');

      // Column-major 12x4 chain on row 1, one cell per column.
      eq(
        record.cells.map((c) => c.effectId),
        [37, 46, 94, 90, 70, 118, 58, 62, 78, 71, 66, 42],
        'real grid effect ids (Input, Comp, Wah, Phaser, Delay, Drive, Amp, Cab, Chorus, Delay, Reverb, Output)',
      );
      for (let col = 0; col < 12; col++) {
        const cell = record.cells[col];
        assert(cell !== undefined, `column ${col} cell missing`);
        eq([cell.row, cell.col, cell.isShunt], [1, col, false], `cell ${col} position/kind`);
      }
      // No shunts and no cable data in this record.
      assert(record.cells.every((c) => c.cableInputMask === undefined), 'no invented cable masks');
      assert(record.cells.every((c) => typeof c.cellWord === 'number'), 'raw cell words carried');
    }
  }
  eq(decoded, cpu.runs.length, 'every captured CPU run decoded as a status record');
});

// 3. 640-byte III/FM9 variant: 84 cells, 14x6 column-major, shunt encoding.
cases.push(() => {
  const { payload, view } = makePayload(84);
  view.setUint32(STATUS_RECORD_CELLS_OFFSET + 19 * 4, 58, true); // col 3, row 1 -> Amp
  view.setUint32(STATUS_RECORD_CELLS_OFFSET + 83 * 4, 0x400 + 3, true); // last cell -> shunt 3
  view.setUint32(STATUS_RECORD_CELLS_OFFSET + 0 * 4, 0, true); // empty
  const frame = statusFrame(III, payload);

  for (const model of [III, FM9]) {
    const record = parseStatusRecord(statusFrame(model, payload));
    eq(record.payloadBytes, 640, `640-byte payload model 0x${model.toString(16)}`);
    eq(record.cells.length, 2, 'occupied cells');
    // PACKAGE 12: a synthetic 640-byte payload exercises the parser, but the
    // low-u16 cell READ is only validated on the FM3. FM9 is contested (a
    // capture-derived bit-packed decode disagrees); III is an assumption.
    eq(record.cellsValidated, false, `model 0x${model.toString(16)} cells must NOT be marked validated`);
    eq(
      record.cellFormat.status,
      model === FM9 ? 'contested' : 'unknown',
      `model 0x${model.toString(16)} cell-format evidence class`,
    );
    const amp = record.cells.find((c) => c.effectId === 58);
    assert(amp !== undefined, 'Amp cell missing');
    eq([amp.row, amp.col, amp.isShunt], [1, 3, false], 'Amp position (6-row geometry)');
    const shunt = record.cells.find((c) => c.isShunt);
    assert(shunt !== undefined, 'shunt cell missing');
    eq([shunt.shuntIndex, shunt.cellWord], [3, 0x400 + 3], 'shunt = 0x400 + index');
    eq([shunt.row, shunt.col], [5, 13], 'shunt position (last cell of 14x6)');
  }
  eq(parseStatusRecordCells(frame), parseStatusRecord(frame).cells, 'cells view matches record');
});

// 4. Length-driven: the declared payload sizes the grid, so a length that does
//    not match the model's geometry is rejected rather than mis-decoded.
cases.push(() => {
  const fm3Payload = makePayload(48).payload;
  const iiiPayload = makePayload(84).payload;
  // 48 cells declared on an III/FM9 model (6x14 = 84) — the old fixed-offset
  // parser would have decoded garbage.
  let threw = false;
  try {
    parseStatusRecord(statusFrame(III, fm3Payload));
  } catch (err) {
    threw = /48 cells/.test((err as Error).message);
  }
  assert(threw, 'III record with an FM3-sized cell array must be rejected');
  // ...and the same bytes are fine on the FM3 model.
  eq(parseStatusRecord(statusFrame(FM3, fm3Payload)).cells.length, 0, 'FM3-sized record on FM3');
  // A payload that cannot hold the cell array is rejected.
  threw = false;
  try {
    parseStatusRecord(statusFrame(III, new Uint8Array(128)));
  } catch (err) {
    threw = /smaller than the cell array offset/.test((err as Error).message);
  }
  assert(threw, 'payload shorter than +0x130 must be rejected');
  // A cell array that is not a whole number of u32 words is rejected.
  threw = false;
  try {
    parseStatusRecord(statusFrame(III, new Uint8Array(STATUS_RECORD_CELLS_OFFSET + 2)));
  } catch (err) {
    threw = /not a multiple of 4/.test((err as Error).message);
  }
  assert(threw, 'misaligned cell array must be rejected');
  assert(iiiPayload.length === 640, 'III payload is 640 bytes');
});

// 5. Strict framing: declared length law + checksum + sub-op + model correlation.
cases.push(() => {
  const good = statusFrame(FM9, makePayload(84).payload);
  // Truncating the septet stream breaks the declared-length law.
  const truncated = [...good.slice(0, -3), good[good.length - 2], good[good.length - 1]];
  let threw = false;
  try {
    parseStatusRecord(truncated);
  } catch {
    threw = true;
  }
  assert(threw, 'truncated status reply must throw');
  // A flipped checksum must throw.
  const badSum = good.slice();
  badSum[badSum.length - 2] ^= 1;
  threw = false;
  try {
    parseStatusRecord(badSum);
  } catch {
    threw = true;
  }
  assert(threw, 'bad checksum must throw');
  // A different sub-op is not a status record.
  threw = false;
  try {
    parseStatusRecord(statusFrame(FM9, makePayload(84).payload, 0x2f));
  } catch {
    threw = true;
  }
  assert(threw, 'sub 0x2F reply is not a 0x2E status record');
  // Passing a model that disagrees with the frame is rejected (no silent model
  // override), while the omitted model reads the frame's own byte.
  threw = false;
  try {
    parseStatusRecord(good, III);
  } catch {
    threw = true;
  }
  assert(threw, 'model mismatch must be rejected');
  eq(parseStatusRecord(good).model, FM9, 'model inferred from the frame');
});

// 6. PACKAGE 12: the per-model cell-format claim is explicit and stable.
//    Only the FM3 is hardware-validated; FM9 is contested; the III is unknown.
cases.push(() => {
  eq(statusCellFormatFor(FM3).status, 'validated', 'FM3 status');
  eq(isStatusCellLayoutVerified(FM3), true, 'FM3 verified');
  eq(statusCellFormatFor(FM9).status, 'contested', 'FM9 status');
  eq(statusCellFormatFor(FM9).hardwareValidated, false, 'FM9 not hardware-validated');
  eq(isStatusCellLayoutVerified(FM9), false, 'FM9 not verified');
  assert(
    /bit-packed/.test(statusCellFormatFor(FM9).note) && statusCellFormatFor(FM9).closingArtifact !== undefined,
    'FM9 cell format must name the competing decode and its closing artifact',
  );
  eq(statusCellFormatFor(III).status, 'unknown', 'III status');
  eq(isStatusCellLayoutVerified(III), false, 'III not verified');
  assert(statusCellFormatFor(III).closingArtifact !== undefined, 'III closing artifact');
  let threw = false;
  try {
    statusCellFormatFor(0x14);
  } catch {
    threw = true;
  }
  assert(threw, 'an unregistered model must have no cell-format claim');

  // The fail-closed gate: callers that would ACT on the ids can refuse
  // unvalidated models. The same 640-byte payload parses on FM3 geometry only.
  const payload = makePayload(84).payload;
  for (const model of [FM9, III]) {
    let gated = false;
    try {
      parseStatusRecord(statusFrame(model, payload), undefined, 'test', { requireValidatedCells: true });
    } catch (err) {
      gated = /not hardware-validated/.test((err as Error).message);
    }
    assert(gated, `model 0x${model.toString(16)} must fail closed with requireValidatedCells`);
  }
  const fm3 = parseStatusRecord(statusFrame(FM3, makePayload(48).payload), undefined, 'test', { requireValidatedCells: true });
  eq(fm3.cellsValidated, true, 'FM3 passes the validated-cells gate');
});

export const GEN3_STATUS_RECORD_CASE_COUNT = cases.length;

export function runGen3StatusRecordTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(
        `gen3/common status record case ${i + 1}/${cases.length} failed: ${(err as Error).message}`,
      );
    }
  });
}
