/**
 * Gen-3 device writer — preset rename opcode regression (audit defect D-12).
 *
 * `makeWriter().rename('preset', …)` sent the II-ported `fn 0x09`
 * SET_PRESET_NAME envelope. The gen-3 catalogue's function tables have no 0x09
 * entry, so the device answers error 5 (nothing is renamed). The live path now
 * sends `fn=0x01 sub=0x28` (`buildRenamePreset`), the editor's own name write.
 *
 * The harness is a fake MIDI connection: it records every outbound frame and
 * times out the rejection watch, which is the device's silent-accept case.
 */
import { makeWriter } from '../../../src/devices/gen3/writer.js';
import { createModernFractalCodec } from '../../../src/gen3/axe-fx-iii/index.js';
import { fractalChecksum } from '../../../src/shared/checksum.js';
import type { DeviceWriter, DispatchCtx } from '../../../src/core/protocol-generic/types.js';
import type { ModernCatalog } from '../../../src/devices/gen3/catalog.js';

const FM3 = 0x11;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: ${a} !== expected ${e}`);
}

interface Harness {
  ctx: DispatchCtx;
  writer: DeviceWriter;
  sent: number[][];
}

/**
 * Build a writer for one model byte. `rejectWith` (a result code) makes the
 * connection emit a 0x64 MULTIPURPOSE_RESPONSE; otherwise the watch times out
 * (the device's silent accept).
 */
function makeHarness(model: number, rejectWith?: number): Harness {
  const codec = createModernFractalCodec(model);
  const sent: number[][] = [];
  const rejection =
    rejectWith === undefined
      ? undefined
      : (() => {
          const body = [0xf0, 0x00, 0x01, 0x74, model, 0x64, 0x01, rejectWith & 0x7f];
          return [...body, fractalChecksum(body), 0xf7];
        })();

  const conn = {
    send: (bytes: number[]) => {
      sent.push([...bytes]);
    },
    receiveSysEx: () => Promise.reject(new Error('timeout')),
    receiveSysExMatching: (predicate: (b: number[]) => boolean, timeoutMs = 50) =>
      new Promise<number[]>((resolve, reject) => {
        if (rejection !== undefined && predicate(rejection)) {
          resolve(rejection);
          return;
        }
        setTimeout(() => reject(new Error(`no matching reply within ${timeoutMs}ms`)), 0);
      }),
    onMessage: () => () => {},
    hasInput: false,
    close: () => {},
  };

  const writer = makeWriter({
    codec,
    // rename touches no catalog entry.
    catalog: {} as unknown as ModernCatalog,
    shape: {
      id: 'fm3',
      grid: { rows: 4, cols: 12 },
      scene_count: 8,
      channel_names: ['A', 'B', 'C', 'D'],
      preset_count: 512,
      supportsSave: false,
    },
    deviceLabel: 'FM3',
    connectionLabel: 'test',
    betaWarning: '',
    getResponseTimeoutMs: 50,
  });

  const ctx = { conn, descriptor: {} } as unknown as DispatchCtx;
  return { ctx, writer, sent };
}

const cases: Array<() => Promise<void>> = [];

// 1. Rename emits fn=0x01 sub=0x28 (60 bytes, 32-byte name tail), never fn 0x09.
cases.push(async () => {
  const { ctx, writer, sent } = makeHarness(FM3);
  const result = await writer.rename(ctx, 'preset', 'TEST RIG');
  assert(result.acked === true, 'rename should report accepted on a silent device');
  eq(sent.length, 1, 'one frame on the wire');
  const frame = sent[0]!;
  eq([frame[0], frame[1], frame[2], frame[3], frame[4], frame[5]], [0xf0, 0, 1, 0x74, FM3, 0x01], 'envelope');
  eq([frame[6], frame[7]], [0x28, 0x00], 'sub-op is 0x28 (preset-name write), NOT fn 0x09');
  eq([frame[19], frame[20]], [32, 0], 'declared name length 32');
  eq(frame.length, 60, '60-byte sub-0x28 frame');
  eq(frame, createModernFractalCodec(FM3).buildRenamePreset('TEST RIG'), 'codec bytes');
});

// 2. A 0x64 rejection is surfaced as a rejection and names the new opcode.
cases.push(async () => {
  const { ctx, writer, sent } = makeHarness(FM3, 0x05);
  const result = await writer.rename(ctx, 'preset', 'X');
  assert(result.acked === false, 'a rejected rename must not be reported as acked');
  assert(
    /fn=0x01 sub=0x28/.test(result.warning ?? '') && !/0x09/.test(result.warning ?? ''),
    `rejection warning must reference sub=0x28: ${result.warning}`,
  );
  eq(sent[0]![6], 0x28, 'still the sub-0x28 frame');
});

// 3. Names longer than the 32-byte field are refused before a frame is sent.
cases.push(async () => {
  const { ctx, writer, sent } = makeHarness(FM3);
  let threw = false;
  try {
    await writer.rename(ctx, 'preset', 'X'.repeat(33));
  } catch {
    threw = true;
  }
  assert(threw, '33-char name must throw');
  eq(sent.length, 0, 'no frame for an invalid name');
});

export const GEN3_WRITER_RENAME_CASE_COUNT = cases.length;

export async function runGen3WriterRenameTests(): Promise<void> {
  for (let i = 0; i < cases.length; i++) {
    try {
      await cases[i]!();
    } catch (err) {
      throw new Error(`gen3 writer rename case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  }
}
