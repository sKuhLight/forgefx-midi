/**
 * C6 — the READ path dispatches on the registry's topology union.
 *
 * Acceptance list (multidevice/core/DEHARDCODE-REQUIREMENTS.md §7):
 *   1. FM3 frame → 12x4 with the FM3 cell layout (golden, byte-identical).
 *   2. FM9 frame → 14x6 wide layout, and the capability reports `contested`.
 *   3. III frame → wide layout attempted, `cellEncoding.state === 'unknown'`
 *      surfaced to the caller.
 *   4. `parseStatusRecord(vp4Frame)` throws; `parseStatusRecord(am4Frame)` throws.
 *   5. a 4-cell frame passed with model 0x12 does NOT silently decode as FM3.
 *
 * The pre-C6 defect this locks out: `geometryFor` inferred a grid from the cell
 * count for ANY model byte, so a linear device (VP4 0x14 / AM4 0x15) got a
 * plausible 4x12/6x14 ghost grid, and an FM9-sized frame could be decoded as an
 * FM3-shaped one. The geometry and the cell-encoding confidence now come from
 * `deviceProfile(model).topology` (W-CORE C1/C6) — see `gridTopologyFor`.
 *
 * The FM3 half reuses the REAL capture: three frozen 590-byte FM3 sub 0x2E
 * replies in `test/gen3/fm3/fixtures/telemetry.expected.json` (`cpu-poll`).
 * Those bytes and their decode are the byte-identity anchor; this suite must
 * never need to change them.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  NoGridTopologyError,
  STATUS_RECORD_CELLS_OFFSET,
  STATUS_RECORD_CPU_OFFSET,
  buildStatusRecordPoll,
  gridTopologyFor,
  parseStatusRecord,
  parseStatusRecordCells,
} from '../../../src/gen3/common/statusRecord.js';
import { parseGen3StatusRecord } from '../../../src/gen3/axe-fx-iii/index.js';
import { deviceProfile } from '../../../src/core/protocol/registry/index.js';
import type { GridTopology, LinearTopology } from '../../../src/core/protocol/registry/index.js';
import { deviceTopology } from '../../../src/convert/families.js';
import { fractalChecksum } from '../../../src/shared/checksum.js';
import { encodeSeptetStream } from '../../../src/shared/septetStream.js';

const III = 0x10;
const FM3 = 0x11;
const FM9 = 0x12;
const VP4 = 0x14;
const AM4 = 0x15;

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fm3', 'fixtures');

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: ${a} !== expected ${e}`);
}
function throws(fn: () => unknown, match: RegExp, what: string): void {
  try {
    fn();
  } catch (err) {
    const value = err as Error;
    assert(match.test(value.message), `${what}: threw the wrong error: ${value.message}`);
    return;
  }
  throw new Error(`${what}: did not throw`);
}
const parseHex = (h: string): number[] =>
  (h.replace(/\s+/g, '').match(/../g) ?? []).map((x) => parseInt(x, 16));

/** Wrap a raw status payload in a well-formed sub=0x2E reply frame. */
function statusFrame(model: number, payload: Uint8Array): number[] {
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

/** A synthetic status payload with `cellCount` u32 cell slots. */
function makePayload(cellCount: number): { payload: Uint8Array; view: DataView } {
  const payload = new Uint8Array(STATUS_RECORD_CELLS_OFFSET + cellCount * 4);
  const view = new DataView(payload.buffer);
  view.setFloat32(STATUS_RECORD_CPU_OFFSET, 42.5, true);
  return { payload, view };
}

const cases: Array<() => void> = [];

// 1. FM3 GOLDEN — a real 590-byte reply decodes to the documented 12x4 grid
//    with the FM3 cell layout, and reports `validated` (byte-identity anchor).
cases.push(() => {
  const fixture = JSON.parse(
    readFileSync(join(FIXTURES, 'telemetry.expected.json'), 'utf8'),
  ) as { entries: Array<{ name: string; runs: Array<{ frames: string[] }> }> };
  const cpu = fixture.entries.find((e) => e.name === 'cpu-poll');
  assert(cpu !== undefined, 'cpu-poll fixture entry missing');

  let decoded = 0;
  for (const run of cpu.runs) {
    for (const hexFrame of run.frames) {
      const frame = parseHex(hexFrame);
      let record;
      try {
        record = parseStatusRecord(frame);
      } catch {
        // Non-CPU frames in the run are not status records.
        continue;
      }
      decoded += 1;
      eq(record.model, FM3, 'golden model byte');
      eq(record.payloadBytes, 496, 'golden declared payload');
      eq(frame.length, 590, 'golden frame length');
      eq(record.cellEncoding.state, 'validated', 'FM3 cellEncoding.state');
      eq(record.cellsValidated, true, 'FM3 cells validated');
      eq(record.cellEncoding.layout, deviceProfile(FM3).topology.kind === 'grid'
        ? (deviceProfile(FM3).topology as GridTopology).cellEncoding.layout
        : null, 'FM3 layout comes from the registry');
      // 12 columns x 4 rows; the row-1 chain, one cell per column.
      for (const cell of record.cells) {
        assert(cell.row >= 0 && cell.row < 4, `FM3 row in 0..3: ${cell.row}`);
        assert(cell.col >= 0 && cell.col < 12, `FM3 col in 0..11: ${cell.col}`);
      }
      eq(
        record.cells.map((c) => c.effectId),
        [37, 46, 94, 90, 70, 118, 58, 62, 78, 71, 66, 42],
        'golden effect ids (FM3 cell layout)',
      );
    }
  }
  eq(decoded, cpu.runs.length, 'every captured CPU run decoded as a status record');

  // The poll is byte-identical (C2: model byte required, no default).
  eq(
    buildStatusRecordPoll(FM3),
    parseHex('f0 00 01 74 11 01 2e 00 00 00 00 00 00 00 00 00 00 00 00 00 00 3b f7'),
    'FM3 status poll bytes',
  );
});

// 2. FM9 — the wide 14x6 geometry decodes, but the cell layout is CONTESTED.
cases.push(() => {
  const { payload, view } = makePayload(84);
  view.setUint32(STATUS_RECORD_CELLS_OFFSET + 19 * 4, 58, true); // col 3, row 1 -> Amp
  const record = parseStatusRecord(statusFrame(FM9, payload));
  eq(record.model, FM9, 'FM9 model byte');
  eq(record.payloadBytes, 640, 'FM9 payload');
  eq(record.cellEncoding.state, 'contested', 'FM9 cellEncoding.state');
  eq(record.cellFormat.status, 'contested', 'FM9 cell-format evidence class');
  eq(record.cellsValidated, false, 'FM9 cells are not device truth');
  const amp = record.cells.find((c) => c.effectId === 58);
  assert(amp !== undefined, 'FM9 wide-grid Amp cell missing');
  eq([amp.row, amp.col], [1, 3], 'FM9 decode uses the 6-row (14-wide) geometry');
  // The registry is the source, not a literal: compare to the profile itself.
  const topology = deviceProfile(FM9).topology as GridTopology;
  eq([topology.rows, topology.cols], [6, 14], 'FM9 registry geometry');
});

// 3. III — the wide layout is ATTEMPTED, and `unknown` is surfaced (never
//    "validated" and never "unsupported").
cases.push(() => {
  const { payload, view } = makePayload(84);
  view.setUint32(STATUS_RECORD_CELLS_OFFSET + 83 * 4, 0x400 + 3, true); // last cell -> shunt
  const record = parseGen3StatusRecord(statusFrame(III, payload));
  eq(record.cellEncoding.state, 'unknown', 'III cellEncoding.state');
  eq(record.cellFormat.status, 'unknown', 'III cell-format evidence class');
  eq(record.cellsValidated, false, 'III cells are not device truth');
  const shunt = record.cells.find((c) => c.isShunt);
  assert(shunt !== undefined, 'III shunt cell missing (wide layout attempted)');
  eq([shunt.row, shunt.col, shunt.shuntIndex], [5, 13, 3], 'III shunt at the last cell of 14x6');
});

// 4. LINEAR devices have NO grid: VP4 and AM4 frames are refused with the
//    topology error, on every read entry point. Pre-C6 these returned a ghost.
cases.push(() => {
  const vp4Frame = statusFrame(VP4, makePayload(48).payload);
  const am4Frame = statusFrame(AM4, makePayload(84).payload);
  for (const [label, frame] of [['VP4', vp4Frame], ['AM4', am4Frame]] as const) {
    throws(() => parseStatusRecord(frame), /LINEAR topology \(no grid\)/, `parseStatusRecord(${label})`);
    throws(() => parseStatusRecordCells(frame), /LINEAR topology \(no grid\)/, `parseStatusRecordCells(${label})`);
    throws(() => parseGen3StatusRecord(frame), /LINEAR topology \(no grid\)/, `parseGen3StatusRecord(${label})`);
    // The error is typed and carries the registry facts.
    try {
      parseStatusRecord(frame);
    } catch (err) {
      assert(err instanceof NoGridTopologyError, `${label} must raise NoGridTopologyError`);
      const typed = err as NoGridTopologyError;
      eq(typed.modelByte, label === 'VP4' ? VP4 : AM4, `${label} error model byte`);
      eq(typed.slots, 4, `${label} error slot count`);
      assert(['vp4', 'am4'].includes(typed.device), `${label} error names the registry slug: ${typed.device}`);
    }
  }
  // Explicitly passing the linear model must not help either.
  throws(
    () => parseStatusRecord(statusFrame(FM3, makePayload(48).payload), VP4),
    /LINEAR topology \(no grid\)/,
    'parseStatusRecord(FM3 frame, VP4 model)',
  );
  // Both linear profiles are linear in the registry (evidence, not a literal).
  eq((deviceProfile(VP4).topology as LinearTopology).kind, 'linear', 'VP4 registry topology');
  eq((deviceProfile(AM4).topology as LinearTopology).kind, 'linear', 'AM4 registry topology');
});

// 5. No cell-count inference: a 4-cell frame with model 0x12 is rejected
//    against the FM9's 6x14 geometry instead of being decoded as FM3.
cases.push(() => {
  throws(
    () => parseStatusRecord(statusFrame(FM9, makePayload(4).payload)),
    /declares a 6x14 grid \(84 cells\) but the payload carries 4 cells/,
    '4-cell frame on FM9',
  );
  // An FM3-sized array on FM9 is the same rejection (one message, one law).
  throws(
    () => parseStatusRecord(statusFrame(FM9, makePayload(48).payload)),
    /declares a 6x14 grid \(84 cells\) but the payload carries 48 cells/,
    '48-cell frame on FM9',
  );
  // And an unregistered byte has no topology claim at all (C2/C6: no fallback).
  throws(
    () => parseStatusRecord(statusFrame(0x13, makePayload(48).payload)),
    /unsupported model byte/i,
    'unregistered model byte',
  );
});

// 6. The geometry helper is the registry's topology, not a private table.
cases.push(() => {
  for (const model of [III, FM3, FM9]) {
    const topology = deviceProfile(model).topology as GridTopology;
    eq(topology.kind, 'grid', `model 0x${model.toString(16)} is a grid`);
    eq(gridTopologyFor(model), topology, `gridTopologyFor returns the profile topology`);
    eq(topology.rows * topology.cols, topology.cells, `model 0x${model.toString(16)} rows*cols == cells`);
  }
  throws(() => gridTopologyFor(VP4), /LINEAR topology \(no grid\)/, 'gridTopologyFor(VP4)');
  throws(() => gridTopologyFor(AM4), /LINEAR topology \(no grid\)/, 'gridTopologyFor(AM4)');
  // Cell-encoding state is the registry's, per model.
  eq((deviceProfile(FM3).topology as GridTopology).cellEncoding.state, 'validated', 'FM3 registry cellEncoding');
  eq((deviceProfile(FM9).topology as GridTopology).cellEncoding.state, 'contested', 'FM9 registry cellEncoding');
  eq((deviceProfile(III).topology as GridTopology).cellEncoding.state, 'unknown', 'III registry cellEncoding');
});

// 7. The converter's topology union and the registry agree for the five
//    campaign devices. `convert/families.ts:deviceTopology` predates the
//    registry and is deliberately left on its own union (gen-1/gen-2 are out of
//    scope and the converter's `confirmed` flags are a separate claim), so this
//    consistency check is the guard that they cannot drift.
cases.push(() => {
  const grid = (device: 'axe-fx-iii' | 'fm3' | 'fm9', model: number): void => {
    const converter = deviceTopology(device);
    const profile = deviceProfile(model).topology as GridTopology;
    eq(converter.kind, 'grid', `${device} converter topology kind`);
    if (converter.kind !== 'grid') return;
    eq([converter.rows, converter.cols], [profile.rows, profile.cols], `${device} grid agrees with the registry`);
  };
  grid('axe-fx-iii', III);
  grid('fm3', FM3);
  grid('fm9', FM9);

  const am4 = deviceTopology('am4');
  eq(am4.kind, 'slots', 'AM4 converter topology kind');
  eq((deviceProfile(AM4).topology as LinearTopology).kind, 'linear', 'AM4 registry topology is linear');
  if (am4.kind === 'slots') eq(am4.slots, (deviceProfile(AM4).topology as LinearTopology).slots, 'AM4 slots agree');

  const vp4 = deviceTopology('vp4');
  eq(vp4.kind, 'chain', 'VP4 converter topology kind');
  eq((deviceProfile(VP4).topology as LinearTopology).kind, 'linear', 'VP4 registry topology is linear');
  if (vp4.kind === 'chain') eq(vp4.slots, (deviceProfile(VP4).topology as LinearTopology).slots, 'VP4 slots agree');
});

export const TOPOLOGY_READ_CASE_COUNT = cases.length;

export function runTopologyReadTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(
        `gen3/common topology-read case ${i + 1}/${cases.length} failed: ${(err as Error).message}`,
      );
    }
  });
}
