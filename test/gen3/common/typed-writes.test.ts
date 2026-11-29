/**
 * PACKAGE 10 — typed WRITE codecs: `0x00`, `0x0A`-`0x0F`, `0x12`, `0x52`,
 * `0x70`, `0x81`.
 *
 * Every request frame below is pinned BYTE-EXACT against the catalogue's
 * `func1.request` container (sub/eid/pid/value: 5 LSB-first septets/f5/len).
 * Every parser case decodes a real-shaped 23-byte func-1 echo and the `0x64`
 * acknowledgement channel (`gen3/common/ack.ts`, package 8).
 *
 * The suite also pins the metadata gate: `direction: 'write'` and
 * `deviceExecution: 'requires-operator-authorization'` on every contract, and
 * the absence of a builder for every op on the unqualified list.
 */
import { fractalChecksum } from '../../../src/shared/checksum.js';
import { encode14 } from '../../../src/shared/septet16.js';
import { pack5Septet32 } from '../../../src/shared/septet32.js';
import {
  GEN3_EFFECT_ID_ALIAS_MAX,
  GEN3_EFFECT_ID_ALIAS_MIN,
  GEN3_EFFECT_ID_MAX,
  GEN3_PARAM_ID_MAX,
  GEN3_PARAM_ID_RESERVED_MAX,
  GEN3_PARAM_ID_RESERVED_MIN,
  GEN3_TYPED_SET_VALUE_SUBOPS,
  GEN3_TYPED_WRITE_CONTRACTS,
  GEN3_TYPED_WRITE_SUBOPS,
  GEN3_UNQUALIFIED_WRITES,
  GEN3_WRITE_DEVICE_EXECUTION,
  GEN3_WRITE_DIRECTION,
  SUB_CONTROL_EVENT_ACTION,
  SUB_SET_BYPASS,
  SUB_SHARED_SCRATCH_WRITE,
  SUB_TYPED_SET_00,
  SUB_TYPED_SET_0A,
  SUB_TYPED_SET_0B,
  SUB_TYPED_SET_0C,
  SUB_TYPED_SET_0D,
  SUB_TYPED_SET_0E,
  SUB_TYPED_SET_0F,
  SUB_TYPED_SET_CONTINUOUS,
  buildControlEventAction,
  buildScratchWordWrite,
  buildSetBypass,
  buildTypedSetContinuous,
  buildTypedSetGroup00,
  buildTypedSetGroup0A,
  buildTypedSetGroup0B,
  buildTypedSetGroup0C,
  buildTypedSetGroup0D,
  buildTypedSetGroup0E,
  buildTypedSetGroup0F,
  buildTypedSetRequest,
  gen3TypedWriteContract,
  parseTypedWriteAck,
  parseTypedWriteAcknowledgement,
  parseTypedWriteReply,
} from '../../../src/gen3/common/writeOps.js';
import { FUNC1_STATUS, parseFunc1Reply } from '../../../src/gen3/common/container.js';
import { parseGen3Ack } from '../../../src/gen3/common/ack.js';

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
const parseHex = (h: string): number[] => (h.match(/../g) ?? []).map((x) => parseInt(x, 16));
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

/** One func-1 echo: F0 00 01 74 model 01 | sub | eid | pid | value | status | len | payload | cs F7. */
function replyFrame(
  model: number,
  subOp: number,
  effectId: number,
  paramId: number,
  value: number,
  status = 0,
): number[] {
  const body = [
    0xf0, 0x00, 0x01, 0x74, model, 0x01,
    ...encode14(subOp),
    ...encode14(effectId),
    ...encode14(paramId),
    ...pack5Septet32(value),
    ...encode14(status),
    ...encode14(0),
  ];
  return [...body, fractalChecksum(body), 0xf7];
}

/** One 10-byte `0x64` frame echoing `func` with `code`. */
function ackFrame(func: number, code: number, model = FM3): number[] {
  const body = [0xf0, 0x00, 0x01, 0x74, model, 0x64, func, code];
  return [...body, fractalChecksum(body), 0xf7];
}

const cases: Array<() => void> = [];

// 1. Metadata — every contract is a write, gated for operator authorization,
//    and the package does not claim a hardware write receipt.
cases.push(() => {
  assert(GEN3_WRITE_DIRECTION === 'write', 'write direction marker changed');
  assert(
    GEN3_WRITE_DEVICE_EXECUTION === 'requires-operator-authorization',
    'device execution marker changed',
  );
  assert(GEN3_TYPED_WRITE_CONTRACTS.length === 11, `expected 11 write contracts, got ${GEN3_TYPED_WRITE_CONTRACTS.length}`);
  assert(GEN3_TYPED_WRITE_SUBOPS.length === 11, 'sub-op inventory mismatch');
  for (const contract of GEN3_TYPED_WRITE_CONTRACTS) {
    assert(contract.direction === 'write', `${contract.id}: direction is not write`);
    assert(
      contract.deviceExecution === 'requires-operator-authorization',
      `${contract.id}: device execution gate missing`,
    );
    assert(contract.evidence === 'catalogue-static', `${contract.id}: evidence is not catalogue-static`);
    assert(contract.requestBytes === 23 && contract.replyBytes === 23, `${contract.id}: frame geometry changed`);
    assert(GEN3_TYPED_WRITE_SUBOPS.includes(contract.subOp), `${contract.id}: sub-op missing from inventory`);
    assert(gen3TypedWriteContract(contract.subOp) === contract, `${contract.id}: lookup returned another contract`);
  }
  assert(
    GEN3_TYPED_SET_VALUE_SUBOPS.length === 7,
    'the typed SET value groups must stay exactly 0x00 + 0x0A-0x0F',
  );
  assert(gen3TypedWriteContract(SUB_TYPED_SET_0A)?.id === 'func:0x01/sub:0x0A', '0x0A contract id padding');
  assert(gen3TypedWriteContract(SUB_TYPED_SET_0F)?.id === 'func:0x01/sub:0x0F', '0x0F contract id padding');
  assert(gen3TypedWriteContract(SUB_TYPED_SET_00)?.id === 'func:0x01/sub:0x00', '0x00 contract id padding');
  for (const subOp of GEN3_TYPED_SET_VALUE_SUBOPS) {
    const contract = gen3TypedWriteContract(subOp);
    assert(contract !== undefined, `0x${subOp.toString(16)} has no contract`);
    assert(contract.evidence === 'catalogue-static', `0x${subOp.toString(16)} claims a receipt`);
  }
  // 0x52 is the only op whose CATALOGUE facet is physical; this campaign still has no receipt.
  const continuous = gen3TypedWriteContract(SUB_TYPED_SET_CONTINUOUS);
  assert(continuous !== undefined, '0x52 contract missing');
  assert(continuous.catalogueEvidence === 'physical-device-validated', '0x52 catalogue facet should stay physical');
  assert(continuous.evidence === 'catalogue-static', '0x52 must not claim a campaign receipt');
  assert(continuous.catalogueValidatedModels.includes(FM3), '0x52 FM3 catalogue validation lost');
});

// 2. Unqualified ops stay gated: listed with a reason and no builder/contract.
cases.push(() => {
  const ids = GEN3_UNQUALIFIED_WRITES.map((entry) => entry.id);
  for (const expected of ['func:0x01/sub:0x10', 'func:0x01/sub:0x33', 'func:0x01/sub:0x37', 'func:0x01/sub:0x39']) {
    assert(ids.includes(expected), `${expected} is no longer on the unqualified list`);
  }
  for (const entry of GEN3_UNQUALIFIED_WRITES) {
    assert(entry.reason.length > 20, `${entry.id}: gate reason is not stated`);
  }
  for (const gated of [0x10, 0x33, 0x37, 0x39, 0x56, 0x7b, 0x13, 0x17]) {
    assert(gen3TypedWriteContract(gated) === undefined, `0x${gated.toString(16)} must have no typed-write contract`);
    expectThrow(`0x${gated.toString(16)} typed SET`, () =>
      buildTypedSetRequest(gated, 1, 1, { kind: 'u32', value: 0 }, FM3),
    );
  }
  // The reserved-verb constants exist but the gated numbers are NOT among the write ops.
  assert(!GEN3_TYPED_WRITE_SUBOPS.includes(0x10), '0x10 leaked into the write inventory');
  assert(!GEN3_TYPED_WRITE_SUBOPS.includes(0x33), '0x33 leaked into the write inventory');
});

// 3. sub 0x00 — pinned u32 SET, D-04 catalogue form.
cases.push(() => {
  const frame = buildTypedSetGroup00(0x040, 0x10, { kind: 'u32', value: 7 }, FM3);
  pin(frame, 'f0000174110100004000100007000000000000000042f7', '0x00 u32 SET');
  assert(frame.length === 23, `0x00 request is ${frame.length} bytes, not 23`);
  assert(frame[6] === 0x00 && frame[7] === 0x00, '0x00 sub-op is not two zero septets');
  assert(frame[8] === 0x40 && frame[9] === 0x00, '0x00 effect id is not 40 00');
  assert(frame[10] === 0x10 && frame[11] === 0x00, '0x00 param id is not 10 00');
  assert(frame[12] === 0x07, '0x00 value septet 0 is not the u32 low septet');
  // D-04: the reading is the shared value block, documented as such — NOT a formatted string.
  const contract = gen3TypedWriteContract(SUB_TYPED_SET_00);
  assert(contract !== undefined, '0x00 contract missing');
  const notes = contract.notes.join(' ');
  assert(notes.includes('D-04 RESOLVED'), '0x00 must record the D-04 resolution');
  assert(notes.includes('shared value'), '0x00 must state the shared-block reading');
  assert(notes.includes('NOT this operation'), '0x00 must reject the formatted-string reading');
  // A 35-bit value field is impossible by construction: only 5 septets are emitted.
  expectThrow('0x00 value above 32 bits', () =>
    buildTypedSetGroup00(0, 0, { kind: 'u32', value: 0x100000000 }, FM3),
  );
});

// 4. sub 0x00 — f32 SET is the same 32 wire bits; the reply is the POST-callback word.
cases.push(() => {
  const frame = buildTypedSetGroup00(0, 5, { kind: 'f32', value: 0.5 }, FM3);
  pin(frame, 'f000017411010000000005000000007803000000006bf7', '0x00 f32 SET');
  // 0.5 -> IEEE-754 0x3F000000 -> LSB-first septets 00 00 00 78 03.
  assert(
    frame.slice(12, 17).join(',') === '0,0,0,120,3',
    `0x00 f32 septets ${frame.slice(12, 17).join(',')}`,
  );
  // The reply reports block->0x158[paramId] AFTER the callback — not the request value.
  const reply = replyFrame(FM3, SUB_TYPED_SET_00, 0, 5, 0x3f000000, 0);
  const parsed = parseTypedWriteReply(reply, SUB_TYPED_SET_00, { model: FM3, effectId: 0, paramId: 5 });
  assert(parsed.accepted, '0x00 reply not accepted');
  assert(Math.abs(parsed.valueF32 - 0.5) < 1e-7, `0x00 post-callback value ${parsed.valueF32} != 0.5`);
  assert(parsed.contract.subOp === SUB_TYPED_SET_00, '0x00 parsed contract mismatch');
  // Strictness: a declined status is not accepted; a mismatched echo is rejected.
  const declined = parseTypedWriteReply(
    replyFrame(FM3, SUB_TYPED_SET_00, 0, 5, 0, FUNC1_STATUS.PID_OUT_OF_RANGE),
    SUB_TYPED_SET_00,
  );
  assert(!declined.accepted, '0x00 status 3 must not be accepted');
  assert(declined.statusName === 'PID_OUT_OF_RANGE', `0x00 status name ${declined.statusName}`);
  expectThrow('0x00 mismatched pid echo', () =>
    parseTypedWriteReply(reply, SUB_TYPED_SET_00, { paramId: 6 }),
  );
});

// 5. The six typed SET groups 0x0A-0x0F — one shared layout, six sub bytes.
cases.push(() => {
  const builders: Array<[number, (v: Parameters<typeof buildTypedSetGroup0A>[2]) => number[]]> = [
    [SUB_TYPED_SET_0A, (v) => buildTypedSetGroup0A(0x040, 0x10, v, FM3)],
    [SUB_TYPED_SET_0B, (v) => buildTypedSetGroup0B(0x040, 0x10, v, FM3)],
    [SUB_TYPED_SET_0C, (v) => buildTypedSetGroup0C(0x040, 0x10, v, FM3)],
    [SUB_TYPED_SET_0D, (v) => buildTypedSetGroup0D(0x040, 0x10, v, FM3)],
    [SUB_TYPED_SET_0E, (v) => buildTypedSetGroup0E(0x040, 0x10, v, FM3)],
    [SUB_TYPED_SET_0F, (v) => buildTypedSetGroup0F(0x040, 0x10, v, FM3)],
  ];
  const pinned = [
    'f000017411010a00400010000100000000000000004ef7',
    'f000017411010b00400010000100000000000000004ff7',
    'f000017411010c004000100001000000000000000048f7',
    'f000017411010d004000100001000000000000000049f7',
    'f000017411010e00400010000100000000000000004af7',
    'f000017411010f00400010000100000000000000004bf7',
  ];
  builders.forEach(([subOp, build], index) => {
    const frame = build({ kind: 'u32', value: 1 });
    pin(frame, pinned[index]!, `0x${subOp.toString(16)} SET`);
    assert(frame[6] === (subOp & 0x7f) && frame[7] === 0x00, `0x${subOp.toString(16)} sub field`);
    assert(frame.length === 23, `0x${subOp.toString(16)} request is ${frame.length} bytes`);
    // The shared body is identical apart from the sub byte (and its checksum).
    assert(
      frame.slice(8, -2).join(',') === builders[0]![1]({ kind: 'u32', value: 1 }).slice(8, -2).join(','),
      `0x${subOp.toString(16)} body differs from 0x0A`,
    );
  });
  // Value encoding is the same u32/f32 field for all six groups.
  const f32 = buildTypedSetGroup0B(0x25, 0x03, { kind: 'f32', value: 16 }, FM3);
  pin(f32, 'f000017411010b00250003000000000c040000000030f7', '0x0B f32 SET');
  assert(
    f32.slice(12, 17).join(',') === '0,0,0,12,4',
    `0x0B float32(16) septets ${f32.slice(12, 17).join(',')}`,
  );
  // Alias effect ids and reserved pids are the catalogue's own ranges.
  const alias = buildTypedSetGroup0C(0x400, 0x3fac, { kind: 'u32', value: 0xffffffff }, FM3);
  pin(alias, 'f000017411010c0000082c7f7f7f7f7f0f000000004df7', '0x0C alias/reserved');
});

// 6. sub 0x52 — continuous SET, normalized float32.
cases.push(() => {
  pin(
    buildTypedSetContinuous(0x040, 0x10, 0.25, FM3),
    'f0000174110152004000100000000074030000000060f7',
    '0x52 0.25',
  );
  pin(
    buildTypedSetContinuous(0x040, 0x10, 1, FM3),
    'f000017411015200400010000000007c030000000068f7',
    '0x52 1.0',
  );
  pin(
    buildTypedSetContinuous(0x040, 0x10, 0, FM3),
    'f0000174110152004000100000000000000000000017f7',
    '0x52 0.0',
  );
  for (const bad of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
    expectThrow(`0x52 normalized ${bad}`, () => buildTypedSetContinuous(0, 0, bad, FM3));
  }
  assert(gen3TypedWriteContract(SUB_TYPED_SET_CONTINUOUS)?.statusRule === 'zero-is-accepted', '0x52 status rule');
});

// 7. sub 0x12 — SET_BYPASS, 0/1, pid 0 observed.
cases.push(() => {
  pin(buildSetBypass(0x040, false, FM3), 'f0000174110112004000000000000000000000000047f7', '0x12 off');
  pin(buildSetBypass(0x040, true, FM3), 'f0000174110112004000000001000000000000000046f7', '0x12 on');
  assert(buildSetBypass(0x040, true, FM3)[10] === 0x00, '0x12 default pid is not 0');
  const explicit = buildSetBypass(0x040, true, FM3, 0x10);
  assert(explicit[10] === 0x10 && explicit[11] === 0x00, '0x12 explicit pid not encoded');
  // The catalogue gives no block range for this optional pid; only 14 bits is enforced.
  assert(buildSetBypass(0x040, true, FM3, 0x3fff)[10] === 0x7f, '0x12 pid 0x3FFF low septet');
  expectThrow('0x12 pid above 14 bits', () => buildSetBypass(0x040, true, FM3, 0x4000));
  expectThrow('0x12 numeric 2 bypass', () => buildSetBypass(0x040, 2 as unknown as boolean, FM3));
  expectThrow('0x12 string bypass', () => buildSetBypass(0x040, 'on' as unknown as boolean, FM3));
  // The reply is the func-1 echo; status 0 is accepted.
  const parsed = parseTypedWriteReply(replyFrame(FM3, SUB_SET_BYPASS, 0x040, 0, 1, 0), SUB_SET_BYPASS);
  assert(parsed.accepted, '0x12 reply not accepted');
  assert(parsed.valueU32 === 1, '0x12 echo value not reported');
});

// 8. sub 0x70 — shared scratch word, opaque u32, NON-ZERO status is not failure.
cases.push(() => {
  pin(
    buildScratchWordWrite(0xdeadbeef, FM3),
    'f000017411017000000000006f7d36750d0000000039f7',
    '0x70 0xDEADBEEF',
  );
  pin(
    buildScratchWordWrite(0, FM3, 3, 2),
    'f0000174110170000300020000000000000000000064f7',
    '0x70 eid/pid',
  );
  expectThrow('0x70 value above u32', () => buildScratchWordWrite(0x100000000, FM3));
  expectThrow('0x70 non-integer value', () => buildScratchWordWrite(1.5, FM3));
  // Ignored eid/pid: the catalogue types them 2x7 only, so 14-bit values pass.
  assert(buildScratchWordWrite(0, FM3, 0x3000, 0x3fff).length === 23, '0x70 ignored fields must stay 14-bit');
  expectThrow('0x70 eid above 14 bits', () => buildScratchWordWrite(0, FM3, 0x4000, 0));
  expectThrow('0x70 pid above 14 bits', () => buildScratchWordWrite(0, FM3, 0, 0x4000));
  const contract = gen3TypedWriteContract(SUB_SHARED_SCRATCH_WRITE);
  assert(contract?.statusRule === 'nonzero-is-not-failure', '0x70 status rule');
  // The catalogue: the reply keeps status 5 and that is NOT a failure.
  for (const status of [0, 2, 3, 5]) {
    const parsed = parseTypedWriteReply(
      replyFrame(FM3, SUB_SHARED_SCRATCH_WRITE, 0, 0, 0, status),
      SUB_SHARED_SCRATCH_WRITE,
    );
    assert(parsed.accepted, `0x70 status ${status} must stay accepted (catalogue: non-zero is not failure)`);
    assert(parsed.status === status, `0x70 status ${status} not reported`);
  }
});

// 9. sub 0x81 — control-event ACTION, 7-bit trap 01 01, no fields.
cases.push(() => {
  const frame = buildControlEventAction(FM3);
  pin(frame, 'f0000174110101010000000000000000000000000015f7', '0x81 action');
  assert(frame.length === 23, `0x81 request is ${frame.length} bytes`);
  assert(frame[6] === 0x01 && frame[7] === 0x01, '0x81 must travel as the two septets 01 01');
  assert(
    frame.slice(8, 21).every((b) => b === 0),
    '0x81 must carry no effect/param/value/f5/len fields',
  );
  const parsed = parseTypedWriteReply(
    replyFrame(FM3, SUB_CONTROL_EVENT_ACTION, 0, 0, 0, 0),
    SUB_CONTROL_EVENT_ACTION,
  );
  assert(parsed.accepted, '0x81 reply not accepted');
  const contract = gen3TypedWriteContract(SUB_CONTROL_EVENT_ACTION);
  assert(contract !== undefined, '0x81 contract missing');
  assert(
    contract.hazards.some((h) => h.includes("cannot tell 'performed' from 'suppressed'")),
    '0x81 must keep the performed-vs-suppressed hazard',
  );
});

// 10. effect-id / param-id contract ranges.
cases.push(() => {
  const okEids = [0x00, 0x01, GEN3_EFFECT_ID_MAX, GEN3_EFFECT_ID_ALIAS_MIN, GEN3_EFFECT_ID_ALIAS_MAX];
  for (const eid of okEids) {
    buildTypedSetGroup0A(eid, 0, { kind: 'u32', value: 0 }, FM3);
  }
  for (const eid of [GEN3_EFFECT_ID_MAX + 1, GEN3_EFFECT_ID_ALIAS_MIN - 1, GEN3_EFFECT_ID_ALIAS_MAX + 1, -1, 1.5]) {
    expectThrow(`eid ${eid}`, () => buildTypedSetGroup0A(eid, 0, { kind: 'u32', value: 0 }, FM3));
  }
  const okPids = [0, GEN3_PARAM_ID_MAX, GEN3_PARAM_ID_RESERVED_MIN, GEN3_PARAM_ID_RESERVED_MAX];
  for (const pid of okPids) {
    buildTypedSetGroup0A(1, pid, { kind: 'u32', value: 0 }, FM3);
  }
  for (const pid of [GEN3_PARAM_ID_MAX + 1, GEN3_PARAM_ID_RESERVED_MIN - 1, GEN3_PARAM_ID_RESERVED_MAX + 1, -1]) {
    expectThrow(`pid ${pid}`, () => buildTypedSetGroup0A(1, pid, { kind: 'u32', value: 0 }, FM3));
  }
});

// 11. model gate — the gen-3 sub-op models build; VP4 keeps its own plane and is
//     refused here; anything unregistered is refused.
cases.push(() => {
  for (const model of [III, FM3, FM9]) {
    const frame = buildTypedSetGroup0A(0x040, 0x10, { kind: 'u32', value: 1 }, model);
    assert(frame[4] === model, `model ${model} not addressed`);
  }
  for (const model of [0x00, AM4, VP4, 0x7f]) {
    expectThrow(`model 0x${model.toString(16)}`, () =>
      buildTypedSetGroup0A(0x040, 0x10, { kind: 'u32', value: 1 }, model),
    );
  }
});

// 12. the 0x64 acknowledgement channel — pinned bytes, accepted/rejected, and
//     the echo must be func 0x01.
cases.push(() => {
  const okBytes = ackFrame(0x01, 0);
  pin(okBytes, 'f00001741164010071f7', '0x64 ack code 0');
  const ok = parseTypedWriteAck(okBytes);
  assert(ok.outcome === 'accepted', `0x64 code 0 outcome ${ok.outcome}`);
  assert(ok.echoedFunction === 0x01, '0x64 echoed function');
  // Cross-check against the package-8 parser: identical bytes, identical verdict.
  assert(parseGen3Ack(okBytes).code === 0, 'ack code not shared with package 8');
  const declinedBytes = ackFrame(0x01, 5);
  pin(declinedBytes, 'f00001741164010574f7', '0x64 ack code 5');
  const declined = parseTypedWriteAck(declinedBytes);
  assert(declined.outcome === 'rejected', `0x64 code 5 outcome ${declined.outcome}`);
  assert(declined.code === 5, '0x64 code 5 not reported');
  expectThrow('0x64 echoing func 0x14', () => parseTypedWriteAck(ackFrame(0x14, 0)));
  expectThrow('0x64 with a bad checksum', () => {
    const bad = ackFrame(0x01, 0);
    bad[8] = (bad[8]! ^ 0x01) & 0x7f;
    parseTypedWriteAck(bad);
  });
});

// 13. one dispatcher for both acknowledgement channels.
cases.push(() => {
  const viaFunc1 = parseTypedWriteAcknowledgement(
    replyFrame(FM3, SUB_TYPED_SET_0A, 0x040, 0x10, 1, 0),
    SUB_TYPED_SET_0A,
    { effectId: 0x040, paramId: 0x10 },
  );
  assert(viaFunc1.channel === 'func1-reply', `dispatch channel ${viaFunc1.channel}`);
  assert(viaFunc1.accepted, 'func-1 acknowledgement not accepted');
  const viaAck = parseTypedWriteAcknowledgement(ackFrame(0x01, 0), SUB_TYPED_SET_0A);
  assert(viaAck.channel === 'func-0x64', `dispatch channel ${viaAck.channel}`);
  assert(viaAck.accepted, '0x64 acknowledgement not accepted');
  const viaDeclined = parseTypedWriteAcknowledgement(ackFrame(0x01, 5), SUB_TYPED_SET_0A);
  assert(!viaDeclined.accepted, '0x64 code 5 must not be accepted');
  expectThrow('dispatch of a foreign function', () =>
    parseTypedWriteAcknowledgement(
      [...[0xf0, 0x00, 0x01, 0x74, FM3, 0x03, 0x00, 0x00, 0x00], 0x77, 0xf7],
      SUB_TYPED_SET_0A,
    ),
  );
});

// 14. func-1 reply strictness shared with package 4/8: any non-23-byte or
//     non-matching frame is rejected, so a write cannot read a canned success.
cases.push(() => {
  const good = replyFrame(FM3, SUB_TYPED_SET_0A, 0x040, 0x10, 1, 0);
  assert(parseFunc1Reply(good, { subOp: SUB_TYPED_SET_0A }).length === 23, 'container length law changed');
  const casesToReject: Array<[string, number[]]> = [
    ['wrong sub', replyFrame(FM3, SUB_TYPED_SET_0B, 0x040, 0x10, 1, 0)],
    ['truncated', good.slice(0, -2)],
    ['bad checksum', (() => {
      const frame = good.slice();
      frame[18] = (frame[18]! ^ 0x02) & 0x7f;
      return frame;
    })()],
    ['wrong model', replyFrame(FM9, SUB_TYPED_SET_0A, 0x040, 0x10, 1, 0)],
  ];
  for (const [name, frame] of casesToReject) {
    expectThrow(`func-1 ${name}`, () =>
      parseTypedWriteReply(frame, SUB_TYPED_SET_0A, { model: FM3 }),
    );
  }
  const withPayload = replyFrame(FM3, SUB_TYPED_SET_0A, 0x040, 0x10, 1, 0);
  // A lengthened frame cannot sneak through as len 0.
  withPayload.splice(21, 0, 0x00);
  expectThrow('func-1 forged length', () => parseTypedWriteReply(withPayload, SUB_TYPED_SET_0A));
  // `parseHex` keeps the pinned literals honest against the helper.
  assert(parseHex('f00001741164010071f7').length === 10, 'pinned ack literal is not 10 bytes');
});

export const GEN3_TYPED_WRITES_CASE_COUNT = cases.length;

export function runGen3TypedWritesTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(`gen3/common typed-writes case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  });
}
