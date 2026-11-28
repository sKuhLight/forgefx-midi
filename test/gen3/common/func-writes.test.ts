/**
 * PACKAGE 10 — top-level WRITE primitives: `func 0x04` (re-emit) and
 * `func 0x14` (tempo SET).
 *
 * Pins the exact request bytes, the offline emission preview for 0x04, the
 * LSB-first BPM order for 0x14, the FM3 refusal, and the `0x64` ack channel.
 * The 0x04 contract has NO ack and the suite proves the negative.
 */
import { fractalChecksum } from '../../../src/shared/checksum.js';
import { decode14 } from '../../../src/shared/septet16.js';
import {
  FUNC_SYSEX_REEMIT,
  FUNC_TEMPO,
  GEN3_FUNC_WRITE_CONTRACTS,
  GEN3_REEMIT_MAX_FRAME_BYTES,
  GEN3_REEMIT_MAX_PAYLOAD_BYTES,
  GEN3_REEMIT_MIN_FRAME_BYTES,
  GEN3_REEMIT_MIN_PAYLOAD_BYTES,
  GEN3_TEMPO_SET_ALLOWED_MODELS,
  GEN3_TEMPO_SET_REFUSED_MODELS,
  TEMPO_GET_SENTINEL,
  TEMPO_SET_MAX_BPM,
  buildSetTempoRequest,
  buildSysexReemitRequest,
  gen3FuncWriteContract,
  parseSysexReemitAck,
  parseTempoAck,
  parseTempoAcknowledgement,
  parseTempoReply,
  previewSysexReemitFrame,
} from '../../../src/gen3/common/funcWrites.js';
import { GEN3_WRITE_DEVICE_EXECUTION, GEN3_WRITE_DIRECTION } from '../../../src/gen3/common/writeOps.js';

const III = 0x10;
const FM3 = 0x11;
const FM9 = 0x12;
const VP4 = 0x14;
const AM4 = 0x15;

function assert(cond: boolean, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const toHex = (b: ArrayLike<number>): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const pin = (actual: ArrayLike<number>, expected: string, name: string): void => {
  const a = toHex(actual);
  if (a !== expected) throw new Error(`${name}: ${a} != pinned ${expected}`);
};

function expectThrow(name: string, fn: () => unknown): void {
  try {
    fn();
  } catch {
    return;
  }
  throw new Error(`${name} did not throw`);
}

/** One top-level 10-byte frame. */
function frame(model: number, func: number, payload: readonly number[]): number[] {
  const body = [0xf0, 0x00, 0x01, 0x74, model, func, ...payload];
  return [...body, fractalChecksum(body), 0xf7];
}

function ackFrame(func: number, code: number, model = FM3): number[] {
  return frame(model, 0x64, [func, code]);
}

const cases: Array<() => void> = [];

// 1. Metadata — both top-level writes carry the direction/execution gate and
//    catalogue-static evidence; 0x04 has no ack, 0x14 refuses FM3.
cases.push(() => {
  assert(GEN3_FUNC_WRITE_CONTRACTS.length === 2, 'expected two top-level write contracts');
  const reemit = gen3FuncWriteContract(FUNC_SYSEX_REEMIT);
  const tempo = gen3FuncWriteContract(FUNC_TEMPO);
  assert(reemit !== undefined, '0x04 contract missing');
  assert(tempo !== undefined, '0x14 contract missing');
  for (const contract of [reemit, tempo]) {
    assert(contract.direction === GEN3_WRITE_DIRECTION, `${contract.id}: direction is not write`);
    assert(contract.deviceExecution === GEN3_WRITE_DEVICE_EXECUTION, `${contract.id}: execution gate missing`);
    assert(contract.evidence === 'catalogue-static', `${contract.id}: claims a receipt`);
  }
  assert(reemit.acknowledgement === 'none', '0x04 must declare no acknowledgement');
  assert(reemit.sideEffects.length > 0 && reemit.hazards.length > 0, '0x04 side effect/hazard not recorded');
  assert(reemit.hazards.some((h) => h.includes('read-only allowlist')), '0x04 allowlist hazard missing');
  assert(reemit.crossDevice === 'blocked', '0x04 cross-device claim must stay blocked');
  assert(tempo.acknowledgement === 'func-reply-or-ack', '0x14 ack channel changed');
  assert(tempo.crossDevice === 'blocked', '0x14 cross-device claim must stay blocked');
  assert(tempo.refusedModels.includes(FM3), '0x14 must refuse the FM3');
  assert(!tempo.refusedModels.includes(III) && !tempo.refusedModels.includes(FM9), '0x14 must keep III/FM9');
  assert(GEN3_TEMPO_SET_REFUSED_MODELS.length === 1 && GEN3_TEMPO_SET_REFUSED_MODELS[0] === FM3, 'FM3 gate table');
  assert(
    GEN3_TEMPO_SET_ALLOWED_MODELS.length === 2 &&
      GEN3_TEMPO_SET_ALLOWED_MODELS.includes(III) &&
      GEN3_TEMPO_SET_ALLOWED_MODELS.includes(FM9),
    'allowed tempo models',
  );
});

// 2. func 0x04 — pinned request + pinned offline emission.
cases.push(() => {
  const body = [0x00, 0x01, 0x74, 0x11, 0x03, 0x00];
  const request = buildSysexReemitRequest(body, FM3);
  pin(request, 'f0000174110400017411030077f7', '0x04 request');
  assert(request.length === 14, `0x04 request is ${request.length} bytes`);
  assert(request[4] === FM3 && request[5] === FUNC_SYSEX_REEMIT, '0x04 header');
  // The emitted frame: F0 + payload + recomputed XOR + F7 (the host checksum is dropped).
  pin(previewSysexReemitFrame(body), 'f000017411030017f7', '0x04 emission preview');
  // The preview's checksum is XOR over F0+payload, not a copy of the request checksum.
  assert(previewSysexReemitFrame(body)[7] !== request[request.length - 2], '0x04 preview reused the request checksum');
});

// 3. func 0x04 — payload bounds and 7-bit discipline.
cases.push(() => {
  assert(GEN3_REEMIT_MIN_PAYLOAD_BYTES === 1 && GEN3_REEMIT_MIN_FRAME_BYTES === 9, '0x04 min bounds');
  assert(GEN3_REEMIT_MAX_PAYLOAD_BYTES === 0x12d && GEN3_REEMIT_MAX_FRAME_BYTES === 0x135, '0x04 max bounds');
  expectThrow('0x04 empty payload', () => buildSysexReemitRequest([], FM3));
  const max = new Array(GEN3_REEMIT_MAX_PAYLOAD_BYTES).fill(0x00);
  const maxRequest = buildSysexReemitRequest(max, FM3);
  assert(maxRequest.length === GEN3_REEMIT_MAX_FRAME_BYTES, `0x04 max frame ${maxRequest.length}`);
  expectThrow('0x04 payload 0x12E', () => buildSysexReemitRequest(new Array(0x12e).fill(0x00), FM3));
  expectThrow('0x04 non-7-bit payload', () => buildSysexReemitRequest([0x00, 0x80], FM3));
  expectThrow('0x04 embedded F0', () => buildSysexReemitRequest([0xf0], FM3));
  expectThrow('0x04 embedded F7', () => buildSysexReemitRequest([0xf7], FM3));
  expectThrow('0x04 undefined model', () => buildSysexReemitRequest([0x00], 0x00));
  expectThrow('0x04 AM4 model', () => buildSysexReemitRequest([0x00], AM4));
  // A registered non-FM3 model builds: the primitive is a framing transform, not an FM3 op.
  assert(buildSysexReemitRequest([0x00], III)[4] === III, '0x04 model byte not addressed');
});

// 4. func 0x04 — the NEGATIVE ack contract is executable.
cases.push(() => {
  expectThrow('0x04 ack (no frame)', () => parseSysexReemitAck());
  expectThrow('0x04 ack (a plausible 0x64 frame)', () =>
    parseSysexReemitAck(ackFrame(FUNC_SYSEX_REEMIT, 0)),
  );
  try {
    parseSysexReemitAck(ackFrame(FUNC_SYSEX_REEMIT, 0), 'probe');
  } catch (err) {
    assert(
      (err as Error).message.includes('no reply and no ack'),
      `0x04 negative ack reason: ${(err as Error).message}`,
    );
    return;
  }
  throw new Error('0x04 negative ack did not name the contract');
});

// 5. func 0x14 — pinned LSB-first SET frames for III and FM9.
cases.push(() => {
  pin(buildSetTempoRequest(120, III), 'f00001741014780079f7', '0x14 SET 120 III');
  pin(buildSetTempoRequest(120, FM9), 'f0000174121478007bf7', '0x14 SET 120 FM9');
  pin(buildSetTempoRequest(451, III), 'f00001741014430341f7', '0x14 SET 451 III');
  // LSB-FIRST proof across the field: the wire septets must decode back to the BPM.
  for (const bpm of [0, 1, 120, 127, 128, 200, 451, TEMPO_SET_MAX_BPM]) {
    const request = buildSetTempoRequest(bpm, III);
    assert(request.length === 10, `0x14 frame for ${bpm} is ${request.length} bytes`);
    assert(request[6] === (bpm & 0x7f), `0x14 low septet for ${bpm} is ${request[6]}`);
    assert(request[7] === ((bpm >> 7) & 0x7f), `0x14 high septet for ${bpm} is ${request[7]}`);
    assert(decode14(request[6]!, request[7]!) === bpm, `0x14 LSB-first decode for ${bpm}`);
  }
  // 120 -> 78 00; the MSB-first misreading would be 00 78.
  assert(buildSetTempoRequest(120, III).slice(6, 8).join(',') === '120,0', '0x14 BPM order is not LSB-first');
});

// 6. func 0x14 — the FM3 gate and the model/BPM bounds.
cases.push(() => {
  expectThrow('0x14 SET on FM3', () => buildSetTempoRequest(120, FM3));
  try {
    buildSetTempoRequest(120, FM3);
  } catch (err) {
    const message = (err as Error).message;
    assert(message.includes('does not take on the FM3'), `0x14 FM3 reason: ${message}`);
    assert(message.includes('eid 2 / pid 0x20'), `0x14 FM3 pointer: ${message}`);
  }
  for (const model of [VP4, AM4, 0x00, 0x7f]) {
    expectThrow(`0x14 SET on model 0x${model.toString(16)}`, () => buildSetTempoRequest(120, model));
  }
  expectThrow('0x14 GET sentinel as SET', () => buildSetTempoRequest(TEMPO_GET_SENTINEL, III));
  expectThrow('0x14 bpm above 14 bits', () => buildSetTempoRequest(0x4000, III));
  expectThrow('0x14 bpm -1', () => buildSetTempoRequest(-1, III));
  expectThrow('0x14 bpm 120.5', () => buildSetTempoRequest(120.5, III));
  assert(buildSetTempoRequest(TEMPO_SET_MAX_BPM, III).length === 10, '0x14 max BPM must build');
  assert(TEMPO_SET_MAX_BPM === 0x3ffe, '0x14 max BPM constant');
});

// 7. func 0x14 — reply parser (LSB-first, strict).
cases.push(() => {
  const reply = frame(III, FUNC_TEMPO, [0x78, 0x00]);
  pin(reply, 'f00001741014780079f7', '0x14 reply 120');
  const parsed = parseTempoReply(reply, { model: III, expectedBpm: 120 });
  assert(parsed.bpm === 120, `0x14 reply bpm ${parsed.bpm}`);
  assert(parsed.septets[0] === 0x78 && parsed.septets[1] === 0x00, '0x14 reply septet order');
  // 451 -> 43 03 in both directions.
  const reply451 = frame(FM9, FUNC_TEMPO, [0x43, 0x03]);
  assert(parseTempoReply(reply451, { model: FM9, expectedBpm: 451 }).bpm === 451, '0x14 reply 451');
  // The GET sentinel is not a tempo.
  expectThrow('0x14 reply GET sentinel', () => parseTempoReply(frame(III, FUNC_TEMPO, [0x7f, 0x7f])));
  // Strictness.
  expectThrow('0x14 reply wrong model', () => parseTempoReply(reply, { model: FM9 }));
  expectThrow('0x14 reply wrong function', () => parseTempoReply(frame(III, 0x10, [0x78, 0x00])));
  expectThrow('0x14 reply short frame', () => parseTempoReply(reply.slice(0, 9)));
  const badChecksum = reply.slice();
  badChecksum[8] = (badChecksum[8]! ^ 0x01) & 0x7f;
  expectThrow('0x14 reply bad checksum', () => parseTempoReply(badChecksum));
  expectThrow('0x14 reply mismatched BPM', () => parseTempoReply(reply, { expectedBpm: 121 }));
  expectThrow('0x14 reply non-7-bit', () => parseTempoReply(frame(III, FUNC_TEMPO, [0x80, 0x00])));
});

// 8. func 0x14 — the 0x64 ack channel, pinned, plus the two-channel dispatcher.
cases.push(() => {
  const ok = ackFrame(FUNC_TEMPO, 0);
  pin(ok, 'f00001741164140064f7', '0x14 ack code 0');
  const ack = parseTempoAck(ok);
  assert(ack.outcome === 'accepted', `0x14 ack outcome ${ack.outcome}`);
  assert(ack.echoedFunction === FUNC_TEMPO, '0x14 ack echoed function');
  const declined = parseTempoAck(ackFrame(FUNC_TEMPO, 5));
  assert(declined.outcome === 'rejected' && declined.code === 5, '0x14 ack code 5');
  expectThrow('0x14 ack echoing func 0x01', () => parseTempoAck(ackFrame(0x01, 0)));
  const unionReply = parseTempoAcknowledgement(frame(III, FUNC_TEMPO, [0x78, 0x00]), { model: III });
  assert(unionReply.channel === 'func-reply' && unionReply.accepted, '0x14 union func reply');
  assert(unionReply.channel === 'func-reply' && unionReply.reply.bpm === 120, '0x14 union reply bpm');
  const unionAck = parseTempoAcknowledgement(ok);
  assert(unionAck.channel === 'func-0x64' && unionAck.accepted, '0x14 union ack');
  const unionDeclined = parseTempoAcknowledgement(ackFrame(FUNC_TEMPO, 5));
  assert(!unionDeclined.accepted, '0x14 union must reject code 5');
});

export const GEN3_FUNC_WRITES_CASE_COUNT = cases.length;

export function runGen3FuncWritesTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(`gen3/common func-writes case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  });
}
