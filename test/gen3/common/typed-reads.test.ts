/**
 * PACKAGE 13 — the func-1 sub-op 0x00 READ side (the D-04 read half).
 *
 * The read request must be BYTE-IDENTICAL to the package-10 SET encoder (one
 * handler, one encoder), and the reply parser must decode the catalogue's
 * 23-byte `len = 0` echo. The suite pins the D-04 divergence: a payload-bearing
 * reply (the walk's formatted-value-string reading) is a VALID func-1 frame but
 * is REJECTED by this read codec.
 *
 * The suite also pins the honest execution metadata: sub 0x00 is write-capable
 * through `block+0x14C`, so the read side is `readOnlySafe: false` and needs
 * operator authorization.
 */
import { fractalChecksum } from '../../../src/shared/checksum.js';
import { encode14 } from '../../../src/shared/septet16.js';
import { pack5Septet32, float32Bits } from '../../../src/shared/septet32.js';
import { encodeSeptetStream } from '../../../src/shared/septetStream.js';
import { parseFunc1Reply } from '../../../src/gen3/common/container.js';
import {
  SUB_TYPED_READ_00,
  GEN3_TYPED_READ_CONTRACTS,
  GEN3_TYPED_READ_DEVICE_EXECUTION,
  GEN3_TYPED_READ_DIRECTION,
  buildTypedValueReadRequest,
  gen3TypedReadContract,
  isTypedValueReadReply,
  parseTypedValueReadReply,
} from '../../../src/gen3/common/typedReads.js';
import { buildTypedSetGroup00 } from '../../../src/gen3/common/writeOps.js';

const III = 0x10;
const FM3 = 0x11;
const FM9 = 0x12;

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

/**
 * One func-1 echo: F0 00 01 74 model 01 | sub | eid | pid | value | status |
 * len | payload septets | cs F7.
 */
function replyFrame(
  model: number,
  subOp: number,
  effectId: number,
  paramId: number,
  value: number,
  status = 0,
  payloadBytes: readonly number[] = [],
): number[] {
  const payload = encodeSeptetStream(payloadBytes);
  const body = [
    0xf0, 0x00, 0x01, 0x74, model, 0x01,
    ...encode14(subOp),
    ...encode14(effectId),
    ...encode14(paramId),
    ...pack5Septet32(value),
    ...encode14(status),
    ...encode14(payloadBytes.length),
    ...payload,
  ];
  return [...body, fractalChecksum(body), 0xf7];
}

const cases: Array<() => void> = [];

// 1. Metadata — read half of a read-WRITE op, gated, not read-only safe.
cases.push(() => {
  assert(SUB_TYPED_READ_00 === 0x00, 'read sub-op changed');
  assert(GEN3_TYPED_READ_DIRECTION === 'read-write', 'read direction marker changed');
  assert(
    GEN3_TYPED_READ_DEVICE_EXECUTION === 'requires-operator-authorization',
    'read execution gate changed',
  );
  assert(GEN3_TYPED_READ_CONTRACTS.length === 1, `expected 1 read contract, got ${GEN3_TYPED_READ_CONTRACTS.length}`);
  const contract = GEN3_TYPED_READ_CONTRACTS[0]!;
  assert(contract.id === 'func:0x01/sub:0x00', `contract id ${contract.id}`);
  assert(contract.direction === 'read-write', 'sub 0x00 must stay read-write');
  assert(contract.readOnlySafe === false, 'sub 0x00 must never be read-only safe');
  assert(contract.deviceExecution === 'requires-operator-authorization', 'device execution gate');
  assert(contract.requestValueRequired === true, 'the value field is typed required');
  assert(contract.requestBytes === 23 && contract.replyBytes === 23, 'geometry changed');
  assert(contract.payloadFieldSemantics === 'statically-identified', 'payload semantics');
  assert(contract.crossDevice === 'statically-identified', 'cross-device evidence');
  assert(contract.hazards.join(' ').includes('block+0x14C'), 'hazard must name the callback path');
  assert(contract.notes.join(' ').includes('D-04'), 'notes must name D-04');
  assert(contract.notes.join(' ').includes('formatted-value string'), 'notes must name the rejected reading');
  assert(gen3TypedReadContract(0x00) === contract, 'contract lookup');
  assert(gen3TypedReadContract(0x0a) === undefined, '0x0A must not have a read contract');
});

// 2. The read request is the SAME encoder as the package-10 SET, byte-for-byte.
cases.push(() => {
  const readU32 = buildTypedValueReadRequest(0x040, 0x10, { kind: 'u32', value: 7 }, FM3);
  const setU32 = buildTypedSetGroup00(0x040, 0x10, { kind: 'u32', value: 7 }, FM3);
  pin(readU32, 'f0000174110100004000100007000000000000000042f7', 'sub 0x00 read u32(7)');
  assert(toHex(readU32) === toHex(setU32), 'read builder drifted from the package-10 SET encoder');
  assert(readU32.length === 23, `request is ${readU32.length} bytes`);

  const readF32 = buildTypedValueReadRequest(0x000, 0x005, { kind: 'f32', value: 0.5 }, FM3);
  const setF32 = buildTypedSetGroup00(0x000, 0x005, { kind: 'f32', value: 0.5 }, FM3);
  pin(readF32, 'f000017411010000000005000000007803000000006bf7', 'sub 0x00 read f32(0.5)');
  assert(toHex(readF32) === toHex(setF32), 'read f32 drifted from the package-10 SET encoder');

  // Package-10 field validation is inherited, not re-invented.
  expectThrow('read eid 0x13F+1', () => buildTypedValueReadRequest(0x140, 0x10, { kind: 'u32', value: 0 }, FM3));
  expectThrow('read pid 0x104', () => buildTypedValueReadRequest(0x040, 0x104, { kind: 'u32', value: 0 }, FM3));
  expectThrow('read unknown model', () => buildTypedValueReadRequest(0x040, 0x10, { kind: 'u32', value: 0 }, 0x7f));
});

// 3. Reply — post-callback value, status 0 is the only accepted read.
cases.push(() => {
  const reply = parseTypedValueReadReply(replyFrame(FM3, SUB_TYPED_READ_00, 0x040, 0x10, 7), {
    model: FM3,
    effectId: 0x040,
    paramId: 0x10,
  });
  assert(reply.subOp === 0x00, 'sub-op echo');
  assert(reply.effectId === 0x040 && reply.paramId === 0x10, 'eid/pid echo');
  assert(reply.valueU32 === 7, `valueU32 ${reply.valueU32}`);
  assert(reply.valueF32 > 0 && reply.valueF32 < 1e-40, 'f32 view of u32(7) is a denormal');
  assert(reply.status === 0 && reply.accepted, 'status 0 must be accepted');
  assert(reply.statusName === 'OK', `status name ${reply.statusName}`);
  assert(reply.payloadLength === 0, 'reply must carry len 0');
  assert(reply.contract === gen3TypedReadContract(0x00), 'reply contract');

  // A float32 reply word decodes to the same float the table holds.
  const f32 = parseTypedValueReadReply(
    replyFrame(FM3, SUB_TYPED_READ_00, 0x040, 0x10, float32Bits(0.5)),
  );
  assert(f32.valueF32 === 0.5, `valueF32 ${f32.valueF32}`);
});

// 4. Non-zero validity words are NOT accepted reads (2 / 3 / 5 are catalogued).
cases.push(() => {
  for (const [code, name] of [[2, 'BLOCK_UNRESOLVED'], [3, 'PID_OUT_OF_RANGE'], [5, 'SUB_OP_DECLINED']] as const) {
    const reply = parseTypedValueReadReply(replyFrame(FM3, SUB_TYPED_READ_00, 0x040, 0x10, 7, code));
    assert(!reply.accepted, `status ${code} was accepted`);
    assert(reply.status === code, `status ${code} not reported`);
    assert(reply.statusName === name, `status ${code} name ${reply.statusName}`);
  }
  // Structurally valid even when the validity word is NOT accepted: the frame
  // parses, but the caller must check `accepted`.
  const declinedFrame = replyFrame(FM3, SUB_TYPED_READ_00, 0x040, 0x10, 7, 2);
  assert(isTypedValueReadReply(declinedFrame), 'isTypedValueReadReply rejected a well-formed status-2 reply');
  assert(!parseTypedValueReadReply(declinedFrame).accepted, 'status 2 must not be accepted');
});

// 5. D-04 divergence: a payload-bearing reply is a valid func-1 frame but is
//    REJECTED by the catalogue read codec (no formatted-value string here).
cases.push(() => {
  const walkFrame = replyFrame(FM3, SUB_TYPED_READ_00, 0x040, 0x10, 0, 0, [0x41, 0x42, 0x43]);
  assert(
    parseFunc1Reply(walkFrame, { subOp: SUB_TYPED_READ_00 }).payloadLength === 3,
    'the walk-shaped frame is not a valid func-1 reply',
  );
  expectThrow('formatted-value (payload) reply', () => parseTypedValueReadReply(walkFrame));
  assert(!isTypedValueReadReply(walkFrame), 'isTypedValueReadReply accepted a payload-bearing reply');
});

// 6. Reply strictness: model, sub-op echo, eid/pid correlation, checksum.
cases.push(() => {
  const good = replyFrame(FM3, SUB_TYPED_READ_00, 0x040, 0x10, 7);
  expectThrow('read reply model correlation', () => parseTypedValueReadReply(good, { model: FM9 }));
  expectThrow('read reply wrong sub', () => parseTypedValueReadReply(replyFrame(FM3, 0x0a, 0x040, 0x10, 7)));
  expectThrow('read reply eid correlation', () => parseTypedValueReadReply(good, { effectId: 0x041 }));
  expectThrow('read reply pid correlation', () => parseTypedValueReadReply(good, { paramId: 0x11 }));
  expectThrow('read reply truncated', () => parseTypedValueReadReply(good.slice(0, -1)));
  expectThrow('read reply bad checksum', () => {
    const bad = good.slice();
    bad[bad.length - 2] = (bad[bad.length - 2]! ^ 0x01) & 0x7f;
    parseTypedValueReadReply(bad);
  });
  // III-shaped reply is valid for the container; only a model match rejects it.
  assert(parseTypedValueReadReply(replyFrame(III, SUB_TYPED_READ_00, 0x040, 0x10, 7)).model === III, 'III reply');
  assert(isTypedValueReadReply(good), 'isTypedValueReadReply rejected a good frame');
});

export const GEN3_TYPED_READS_CASE_COUNT = cases.length;

export function runGen3TypedReadsTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(`gen3/common typed-reads case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  });
}
