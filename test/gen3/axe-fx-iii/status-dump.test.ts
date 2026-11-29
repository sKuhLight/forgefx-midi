/**
 * Gen-3 fn 0x13 STATUS DUMP — model-byte regression (audit defect D-02).
 *
 * `parseStatusDumpResponse` called `isStatusDumpResponse(bytes)` with the
 * default model byte 0x10, so a reply from an FM3 (0x11) or FM9 (0x12) always
 * threw even though the payload is model-independent. The parser now takes the
 * model byte (free function) and the bound `ModernFractalCodec` threads its own
 * byte through, like every other response predicate.
 *
 * Catalogue `func:0x13`: reply `F0 00 01 74 <model> 13 {idLo idHi flags} x N
 * <xor> F7`; `dd` bit 0 = bypass, bits 3:1 = channel, bits 6:4 = channel count.
 */
import {
  buildStatusDump,
  isStatusDumpResponse,
  parseStatusDumpResponse,
  createModernFractalCodec,
} from '../../../src/gen3/axe-fx-iii/setParam.js';
import { fractalChecksum } from '../../../src/shared/checksum.js';

const III = 0x10;
const FM3 = 0x11;
const FM9 = 0x12;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: ${a} !== expected ${e}`);
}

/** A 0x13 reply with three id-id-dd triples for the given model byte. */
function statusReply(model: number): number[] {
  const body = [
    0xf0, 0x00, 0x01, 0x74, model, 0x13,
    0x3a, 0x00, 0x41, // Amp 58: bypass, channel 0, 4 channels
    0x3e, 0x00, 0x40, // Cab 62: active, channel 0, 4 channels
    0x2a, 0x00, 0x01, // Output 42: bypass, channel 0, 0 channels
  ];
  return [...body, fractalChecksum(body), 0xf7];
}

const expectedEntries = [
  { effectId: 58, bypassed: true, channel: 0, channelCount: 4 },
  { effectId: 62, bypassed: false, channel: 0, channelCount: 4 },
  { effectId: 42, bypassed: true, channel: 0, channelCount: 0 },
];

const cases: Array<() => void> = [];

// 1. Every gen-3 model byte parses its own reply (the regression: FM3/FM9 threw).
cases.push(() => {
  for (const model of [III, FM3, FM9]) {
    const reply = statusReply(model);
    assert(isStatusDumpResponse(reply, model), `isStatusDumpResponse model 0x${model.toString(16)}`);
    eq(
      parseStatusDumpResponse(reply, model),
      expectedEntries,
      `parseStatusDumpResponse model 0x${model.toString(16)}`,
    );
  }
});

// 2. A reply from another model is still rejected — the byte is a filter, not a
//    suggestion.
cases.push(() => {
  const fm3Reply = statusReply(FM3);
  assert(!isStatusDumpResponse(fm3Reply, III), 'FM3 reply must not match the III model byte');
  let threw = false;
  try {
    parseStatusDumpResponse(fm3Reply, III);
  } catch {
    threw = true;
  }
  assert(threw, 'FM3 reply parsed as III must throw');
});

// 3. The bound codec threads its own model byte into the parser (the device
//    drivers' path) — no default-to-0x10 seam remains.
cases.push(() => {
  for (const model of [FM3, FM9]) {
    const codec = createModernFractalCodec(model);
    eq(codec.parseStatusDumpResponse(statusReply(model)), expectedEntries, `codec(0x${model.toString(16)}).parseStatusDumpResponse`);
    let threw = false;
    try {
      codec.parseStatusDumpResponse(statusReply(III));
    } catch {
      threw = true;
    }
    assert(threw, `codec(0x${model.toString(16)}) must reject an III reply`);
  }
});

// 4. Malformed triples still refuse (payload length not a multiple of 3).
cases.push(() => {
  const body = [0xf0, 0x00, 0x01, 0x74, FM3, 0x13, 0x3a, 0x00];
  const malformed = [...body, fractalChecksum(body), 0xf7];
  let threw = false;
  try {
    parseStatusDumpResponse(malformed, FM3);
  } catch (err) {
    threw = /multiple of 3/.test((err as Error).message);
  }
  assert(threw, 'a non-triple payload must be rejected');
});

// 5. The request builder carries the model byte it is given.
cases.push(() => {
  const frame = buildStatusDump(FM3);
  assert(frame[4] === FM3 && frame[5] === 0x13, 'buildStatusDump model/fn bytes');
});

export const GEN3_STATUS_DUMP_CASE_COUNT = cases.length;

export function runGen3StatusDumpTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(`gen3/axe-fx-iii status dump case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  });
}
