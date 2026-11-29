/**
 * Shared gen-3 func-1 container + the sub-op septet encoder.
 *
 * Evidence:
 *  - `defect D-08` in `gen3-protocol/impl-audit/DEEP-AUDIT.md`: five independent
 *    func-1 envelope implementations, a flat 15-byte header that structurally
 *    cannot emit a sub-op >= 0x80.
 *  - `codecs.spl7_two_septet` + `codecs.pack8to7` in
 *    `gen3-protocol/spec/gen3-protocol-spec.json` v2.0.0 (the 7-bit trap).
 *  - `gen3.envelope` for the frame/checksum shape.
 *  - Hardware frames quoted from
 *    `worker-t-direct/results/direct-b-20261128-125608.json` and
 *    `worker-t-direct/results/DIRECT-VALIDATION-20261128.md`.
 */
import {
  FUNC1_MIN_FRAME_BYTES,
  FUNC1_REPLY_HEADER_BYTES,
  FUNC1_REQUEST_HEADER_BYTES,
  buildFunc1Request,
  decodeSubOp14,
  encodeSubOp14,
  func1SubOpOf,
  func1StatusName,
  isFunc1Reply,
  parseFunc1Reply,
} from '../../../src/gen3/common/container.js';
import { buildCpuPoll, buildGraphCurvePoll, buildTunerPoll } from '../../../src/gen3/axe-fx-iii/telemetry.js';
import { decodeSeptetStream, encodeSeptetStream, septetStreamLength } from '../../../src/shared/septetStream.js';

function fail(msg: string): never {
  throw new Error(`[gen3/common container] ${msg}`);
}

const toHex = (b: ArrayLike<number>): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const parseHex = (h: string): number[] => (h.match(/../g) ?? []).map((x) => parseInt(x, 16));

function expectThrow(name: string, fn: () => unknown): void {
  try {
    fn();
  } catch {
    return;
  }
  fail(`${name} did not throw`);
}

// Hardware frames (FM3 fw 13.0, model 0x11).
const AMP58_IN_REQUEST = 'f0000174110120003a0000000000000000000000000ff7';
const AMP58_IN_REPLY = 'f0000174110120003a000000000000000000000800472e7533743a772b1f0025f7';
const AMP58_OUT_REPLY = 'f0000174110121003a000000000000000000000800627f15237617792a1f0000f7';
const CPU_MUTE_REQUEST = 'f000017411011b012a00100000000000000000000035f7';
const CONTROL_INPUT_REPLY = 'f000017411014d002a00100002010000000000080043407d601f74077e014024f7';

export const GEN3_COMMON_CONTAINER_CASE_COUNT = 23;

export function runGen3CommonContainerTests(): void {
  // 1 ── encodeSubOp14: the 7-bit trap, all three charter examples + the <0x80 rule
  const cases: Array<[number, [number, number]]> = [
    [0x9b, [0x1b, 0x01]], // wire 1B 01 — a bare 9B is masked to 0x1B and dispatches raw-GET
    [0x9f, [0x1f, 0x01]], // wire 1F 01 — a bare 9F becomes the enum-label view (C-14)
    [0xa0, [0x20, 0x01]], // wire 20 01 — a bare A0 becomes the grid INPUT meter
    [0x20, [0x20, 0x00]], // even < 0x80 the field is a 14-bit word, never one byte
    [0x4b, [0x4b, 0x00]], // captured 0x4B request carries 4B 00
    [0x00, [0x00, 0x00]],
  ];
  for (const [logical, wire] of cases) {
    const got = encodeSubOp14(logical);
    if (got[0] !== wire[0] || got[1] !== wire[1]) {
      fail(`encodeSubOp14(0x${logical.toString(16)}) = ${toHex(got)} != ${toHex(wire)}`);
    }
    if (decodeSubOp14(got[0], got[1]) !== logical) fail(`decodeSubOp14 round-trip failed for 0x${logical.toString(16)}`);
    if (got[0] > 0x7f || got[1] > 0x7f) fail(`encodeSubOp14(0x${logical.toString(16)}) emitted a non-7-bit septet`);
  }
  expectThrow('encodeSubOp14(-1)', () => encodeSubOp14(-1));
  expectThrow('encodeSubOp14(0x4000)', () => encodeSubOp14(0x4000));
  expectThrow('encodeSubOp14(1.5)', () => encodeSubOp14(1.5));

  // 2 ── the container emits the captured AMP 58 INPUT request byte-for-byte
  if (toHex(buildFunc1Request({ model: 0x11, subOp: 0x20, effectId: 58, paramId: 0 })) !== AMP58_IN_REQUEST) {
    fail(`0x20 eid 58 request ${toHex(buildFunc1Request({ model: 0x11, subOp: 0x20, effectId: 58 }))} != capture`);
  }
  // …and the CPU-mute request with the runner's ignored field-2/3 padding
  if (toHex(buildFunc1Request({ model: 0x11, subOp: 0x9b, effectId: 0x2a, paramId: 0x10 })) !== CPU_MUTE_REQUEST) {
    fail('0x9B request (1B 01) does not reproduce the hardware capture');
  }
  // no byte >= 0x80 in a sub-op >= 0x80 frame (the frame the device actually serviced)
  const muteFrame = buildFunc1Request({ model: 0x11, subOp: 0x9b });
  for (let i = 1; i < muteFrame.length - 1; i++) {
    const byte = muteFrame[i]!;
    if (byte > 0x7f) fail(`0x9B request emitted byte 0x${byte.toString(16)} — the 7-bit trap again`);
  }

  // 3 ── the container is byte-identical to the SHIPPED 0x2E / 0x19 poll builders
  for (const model of [0x10, 0x11, 0x12]) {
    if (toHex(buildFunc1Request({ model, subOp: 0x2e })) !== toHex(buildCpuPoll(model))) {
      fail(`container 0x2E poll differs from buildCpuPoll at model 0x${model.toString(16)}`);
    }
    if (toHex(buildFunc1Request({ model, subOp: 0x19, effectId: 0x23, paramId: 0x02 })) !== toHex(buildTunerPoll(model))) {
      fail(`container 0x19 tuner poll differs from buildTunerPoll at model 0x${model.toString(16)}`);
    }
  }
  // C13: VP4 is not a gen-3 sub-op container member (five fields, no sub-op) —
  // its own reads live in src/devices/gen3/vp4Reads.ts / gen3/vp4/structureBlob.ts.
  expectThrow('container 0x2E poll at model 0x14', () => buildFunc1Request({ model: 0x14, subOp: 0x2e }));
  if (
    toHex(buildFunc1Request({ model: 0x11, subOp: 0x23, effectId: 62, paramId: 0 })) !== toHex(buildGraphCurvePoll(62, 0, 0x11))
  ) {
    fail('container 0x23 curve poll differs from buildGraphCurvePoll');
  }

  // 4 ── reply → semantic fields → request is a true round-trip on a live frame
  const reply = parseFunc1Reply(parseHex(AMP58_IN_REPLY), { model: 0x11, subOp: 0x20, effectId: 58, payloadLength: 8 });
  if (reply.length !== 33 || reply.payloadBytes.length !== 8) fail('0x20 reply framing is not 33 bytes / 8 payload');
  if (reply.status !== 0) fail(`0x20 reply validity ${reply.status} != 0`);
  if (reply.valueU32 !== 0 || reply.valueF32 !== 0) fail('0x20 reply value field is not unused');
  const rebuilt = buildFunc1Request({
    model: reply.model,
    subOp: reply.subOp,
    effectId: reply.effectId,
    paramId: reply.paramId,
    value: reply.valueU32,
    tail: 0,
  });
  if (toHex(rebuilt) !== AMP58_IN_REQUEST) fail(`reply → request round-trip ${toHex(rebuilt)} != capture`);
  // the 0x21 OUTPUT frame decodes through the same container
  if (!isFunc1Reply(parseHex(AMP58_OUT_REPLY), { subOp: 0x21, effectId: 58, payloadLength: 8 })) {
    fail('0x21 OUTPUT reply rejected by the container');
  }
  // and a payload-bearing reply from a non-8-byte shape
  const controlInputs = parseFunc1Reply(parseHex(CONTROL_INPUT_REPLY), { subOp: 0x4d, payloadLength: 8 });
  if (controlInputs.length !== 33) fail('0x4D reply length is not 33');

  // 4b ── request payload packing: `len` declares RAW bytes, the body is septets
  const ampReply = parseFunc1Reply(parseHex(AMP58_IN_REPLY));
  const withPayload = buildFunc1Request({ model: 0x11, subOp: 0x20, effectId: 58, payload: ampReply.payloadBytes });
  if (withPayload[19] !== 0x08 || withPayload[20] !== 0x00) fail('request len field is not the raw payload byte count');
  if (toHex(withPayload.slice(21, 31)) !== '472e7533743a772b1f00') fail('request payload septets != capture septets');
  if (withPayload.length !== 33) fail(`payload request length ${withPayload.length} != 33`);
  expectThrow('payload too large for the len field', () =>
    buildFunc1Request({ model: 0x11, subOp: 0x20, payload: new Uint8Array(0x4000) }),
  );

  // 5 ── septet stream codec: golden septets from the receipts + round-trips
  const inPayload = parseHex('8ebbab3e8ebbab3e');
  if (toHex(encodeSeptetStream(inPayload)) !== '472e7533743a772b1f00') {
    fail(`encodeSeptetStream(AMP58 IN payload) = ${toHex(encodeSeptetStream(inPayload))} != capture`);
  }
  if (toHex(encodeSeptetStream(parseHex('8703ee03fd03fe03'))) !== '43407d601f74077e0140') {
    fail('encodeSeptetStream(0x4D payload) does not reproduce the capture septets');
  }
  for (const n of [0, 1, 4, 7, 8, 496, 512]) {
    const raw = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 0xff);
    const wire = encodeSeptetStream(raw);
    if (wire.length !== septetStreamLength(n)) fail(`septetStreamLength(${n}) != ${wire.length} septets`);
    if (!wire.every((b) => b <= 0x7f)) fail(`encodeSeptetStream(${n}) emitted a non-7-bit septet`);
    if (toHex(decodeSeptetStream(wire, n)) !== toHex(raw)) fail(`septet stream round-trip failed for ${n} bytes`);
  }
  if (septetStreamLength(8) !== 10 || septetStreamLength(512) !== 586) fail('septet length law is not ceil(n*8/7)');
  expectThrow('septetStreamLength(-1)', () => septetStreamLength(-1));

  // 6 ── strictness: every malformed shape is rejected
  const base = parseHex(AMP58_IN_REPLY);
  const badChecksum = [...base];
  badChecksum[badChecksum.length - 2] = (badChecksum[badChecksum.length - 2]! ^ 0x01) & 0x7f;
  const badLength = [...base];
  badLength[19] = 0x09; // declared 9 bytes → the 33-byte frame no longer satisfies the law
  const badFunc = [...base];
  badFunc[5] = 0x02;
  const highBit = [...base];
  highBit[22] = 0x90;
  const truncated = base.slice(0, -3);
  const rejected: Array<[string, number[], Parameters<typeof isFunc1Reply>[1]]> = [
    ['bad checksum', badChecksum, {}],
    ['declared length mismatch', badLength, {}],
    ['wrong function byte', badFunc, { model: 0x11 }],
    ['7-bit violation in the payload', highBit, {}],
    ['truncated frame', truncated, {}],
    ['wrong model', base, { model: 0x10 }],
    ['wrong sub-op', base, { subOp: 0x21 }],
    ['wrong effect id', base, { effectId: 59 }],
    ['wrong payload length', base, { payloadLength: 0 }],
  ];
  for (const [name, frame, match] of rejected) {
    if (isFunc1Reply(frame, match)) fail(`${name} accepted`);
    expectThrow(name, () => parseFunc1Reply(frame, match));
  }
  // a high-bit checksum byte still validates (the receiver compares masked)
  const maskedChecksum = [...base];
  maskedChecksum[maskedChecksum.length - 2] = base[base.length - 2]! | 0x80;
  if (!isFunc1Reply(maskedChecksum, { model: 0x11 })) fail('masked checksum handling regressed');

  // 7 ── constants and the direction-agnostic sub-op reader
  if (6 + FUNC1_REQUEST_HEADER_BYTES + 2 !== FUNC1_MIN_FRAME_BYTES) fail('request header/min frame constants disagree');
  if (FUNC1_REPLY_HEADER_BYTES + 2 !== FUNC1_MIN_FRAME_BYTES) fail('reply header/min frame constants disagree');
  if (func1SubOpOf(parseHex(AMP58_IN_REQUEST)) !== 0x20) fail('func1SubOpOf(request) != 0x20');
  if (func1SubOpOf(parseHex(CPU_MUTE_REQUEST)) !== 0x9b) fail('func1SubOpOf(0x9B request) != 0x9B');
  if (func1SubOpOf([]) !== null) fail('func1SubOpOf(empty) != null');
  if (func1SubOpOf([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7]) !== null) fail('func1SubOpOf(universal SysEx) != null');
  if (func1SubOpOf([0xf0, 0x00, 0x01, 0x74, 0x11, 0x01, 0x9b, 0x00]) !== null) {
    fail('func1SubOpOf accepted a non-7-bit sub-op septet');
  }
  if (func1StatusName(0) !== 'OK' || func1StatusName(5) !== 'SUB_OP_DECLINED' || func1StatusName(9) !== undefined) {
    fail('func1StatusName table is wrong');
  }

  // 8 ── the builder rejects malformed input instead of writing a bad frame
  expectThrow('model 0', () => buildFunc1Request({ model: 0, subOp: 0x20 }));
  expectThrow('model 0x80', () => buildFunc1Request({ model: 0x80, subOp: 0x20 }));
  expectThrow('sub-op 0x4000', () => buildFunc1Request({ model: 0x11, subOp: 0x4000 }));
  expectThrow('effectId 0x4000', () => buildFunc1Request({ model: 0x11, subOp: 0x20, effectId: 0x4000 }));
  expectThrow('value -1', () => buildFunc1Request({ model: 0x11, subOp: 0x20, value: -1 }));
}
