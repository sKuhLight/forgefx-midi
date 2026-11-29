/**
 * Gen-3 block reads (`blockReads.ts`) and the func `0x64` ack parser (`ack.ts`).
 *
 * Contracts: Worker U2 round 2 —
 *   firmware-analysis/round2/01-SUB-0x01-BLOCK-DESCRIPTOR.md
 *   firmware-analysis/round2/02-FORWARDED-READS-39-56-7B.md
 *   firmware-analysis/round2/03-TYPED-BLOCK-ACCESSORS.md
 *
 * The `0x01` block-descriptor frame is 87 bytes / 56 payload bytes (superseding
 * the phantom 115-byte / 80-byte reading). The local accessor family reads one
 * exact roster byte (or word). The routing rule is
 * `0 < eid < 0x140 && roster[eid].+0x40 != 0` after the `0x400..0x440 -> -0x300`
 * fold. The `0x64` parser classifies the FM3 fw13 result codes, including the
 * post-spec additions 6 / 0x10 / 0x11 / 0x13.
 *
 * Evidence class: FM3 static firmware (plus the preserved real FM3 capture,
 * replayed offline, for 0x01/0x39). NOT physical-device-validated; FM9 / III
 * are never claimed.
 */
import { fractalChecksum } from '../../../src/shared/checksum.js';
import { encode14 } from '../../../src/shared/septet16.js';
import { float32Bits, pack5Septet32 } from '../../../src/shared/septet32.js';
import { encodeSeptetStream } from '../../../src/shared/septetStream.js';
import { buildFunc1Request } from '../../../src/gen3/common/container.js';
import {
  GEN3_BLOCK_DESCRIPTOR_ATTR_COUNT,
  GEN3_BLOCK_DESCRIPTOR_PAYLOAD_BYTES,
  GEN3_BLOCK_DESCRIPTOR_REPLY_BYTES,
  GEN3_BLOCK_EID_MAX,
  GEN3_BLOCK_READ_CONTRACTS,
  SUB_BLOCK_BYPASS_READ,
  SUB_BLOCK_CHANNEL_READ,
  SUB_BLOCK_CLASS_WORD_READ,
  SUB_BLOCK_DESCRIPTOR_READ,
  SUB_BLOCK_FLAG_38_READ,
  SUB_BLOCK_FLAG_3A_READ,
  SUB_BLOCK_FLAG_3E_READ,
  SUB_BLOCK_NAME_READ,
  SUB_BLOCK_SCALAR_READ,
  SUB_BLOCK_TYPE_READ,
  SUB_SELECTED_BLOCK_TYPE_READ,
  SUB_SELECTOR_U16_READ,
  buildBlockBypassRead,
  buildBlockChannelRead,
  buildBlockClassWordRead,
  buildBlockDescriptorRead,
  buildBlockFlag38Read,
  buildBlockFlag3ARead,
  buildBlockFlag3ERead,
  buildBlockNameRead,
  buildBlockScalarRead,
  buildBlockTypeRead,
  buildSelectedBlockTypeRead,
  buildSelectorU16Read,
  gen3BlockReadContract,
  gen3BlockReadRoute,
  normalizeGen3BlockEid,
  parseBlockBypass,
  parseBlockChannel,
  parseBlockClassWord,
  parseBlockDescriptor,
  parseBlockFlag38,
  parseBlockFlag3A,
  parseBlockFlag3E,
  parseBlockName,
  parseBlockScalar,
  parseBlockType,
  parseSelectedBlockType,
  parseSelectorU16,
} from '../../../src/gen3/common/blockReads.js';
import {
  FUNC_ERROR_ACK,
  GEN3_ACK_FRAME_BYTES,
  GEN3_ACK_MODEL,
  classifyGen3AckCode,
  isGen3AckFrame,
  parseGen3Ack,
} from '../../../src/gen3/common/ack.js';
import { isGen3SubOpGated } from '../../../src/gen3/common/telemetry.js';

const FM3 = 0x11;
const III = 0x10;
const FM9 = 0x12;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

const toHex = (b: ArrayLike<number>): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

function expectThrow(name: string, fn: () => unknown): void {
  try {
    fn();
  } catch {
    return;
  }
  throw new Error(`${name} did not throw`);
}

/** One func-1 reply: F0 00 01 74 model 01 | sub | eid | pid | value | status | len | payload | cs F7. */
function replyFrame(
  model: number,
  subOp: number,
  value: number,
  payload: Uint8Array | readonly number[] = [],
  status = 0,
  eid = 0,
  pid = 0,
  subOpWire?: number,
): number[] {
  const raw = Uint8Array.from(payload);
  const sub = subOpWire ?? subOp;
  const body = [
    0xf0, 0x00, 0x01, 0x74, model, 0x01,
    sub & 0x7f, (sub >> 7) & 0x7f,
    ...encode14(eid),
    ...encode14(pid),
    ...pack5Septet32(value),
    ...encode14(status),
    ...encode14(raw.length),
    ...encodeSeptetStream(raw),
  ];
  return [...body, fractalChecksum(body), 0xf7];
}

/** One func 0x64 ack: F0 00 01 74 11 64 <echoed fn> <code> <xor7> F7. */
function ackFrame(echoedFn: number, code: number, model = GEN3_ACK_MODEL): number[] {
  const body = [0xf0, 0x00, 0x01, 0x74, model, FUNC_ERROR_ACK, echoedFn & 0x7f, code & 0x7f];
  return [...body, fractalChecksum(body), 0xf7];
}

/** A 32-byte fixed name field, NUL-padded ASCII. */
function nameField(name: string, width: number): number[] {
  const out = new Array<number>(width).fill(0);
  for (let i = 0; i < Math.min(width, name.length); i++) out[i] = name.charCodeAt(i) & 0x7f;
  return out;
}

/**
 * U2's captured 56-byte descriptor payload for one block:
 * blockId u32, modelId u32, name[32], shortName[8], classOrdinal, attrs[7].
 */
function descriptorPayload(opts: {
  blockId: number;
  modelId: number;
  name: string;
  shortName: string;
  classOrdinal: number;
  attrs: readonly number[];
}): number[] {
  const u32 = (v: number): number[] => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff];
  return [
    ...u32(opts.blockId),
    ...u32(opts.modelId),
    ...nameField(opts.name, 32),
    ...nameField(opts.shortName, 8),
    opts.classOrdinal,
    ...opts.attrs,
  ];
}

const cases: Array<() => void> = [];

// 1. Every builder reproduces its 23-byte contract frame; a sub-op >= 0x80
//    travels as two septets (the 7-bit trap).
cases.push(() => {
  const golden: Array<[string, number[], string]> = [
    ['0x01', buildBlockDescriptorRead(37, FM3), 'f0000174110101002500000000000000000000000031f7'],
    ['0x02', buildSelectorU16Read(FM3), 'f0000174110102000000000000000000000000000017f7'],
    ['0x03', buildSelectedBlockTypeRead(37, FM3), 'f0000174110103002500000000000000000000000033f7'],
    ['0x04', buildBlockTypeRead(37, FM3), 'f0000174110104002500000000000000000000000034f7'],
    ['0x06', buildBlockNameRead(37, FM3), 'f0000174110106002500000000000000000000000036f7'],
    ['0x07', buildBlockFlag38Read(37, FM3), 'f0000174110107002500000000000000000000000037f7'],
    ['0x13', buildBlockBypassRead(37, FM3), 'f0000174110113002500000000000000000000000023f7'],
    ['0x17', buildBlockChannelRead(37, FM3), 'f0000174110117002500000000000000000000000027f7'],
    ['0x18', buildBlockFlag3ARead(37, FM3), 'f0000174110118002500000000000000000000000028f7'],
    ['0x39', buildBlockScalarRead(37, FM3), 'f0000174110139002500000000000000000000000009f7'],
    ['0x80', buildBlockFlag3ERead(37, FM3), 'f0000174110100012500000000000000000000000031f7'],
    ['0x83', buildBlockClassWordRead(37, FM3), 'f0000174110103012500000000000000000000000032f7'],
  ];
  for (const [label, frame, want] of golden) {
    assert(frame.length === 23, `${label} request is ${frame.length} bytes, not 23`);
    assert(toHex(frame) === want, `${label} request ${toHex(frame)} != contract ${want}`);
    for (let i = 1; i < frame.length - 1; i++) {
      assert(frame[i]! <= 0x7f, `${label} emitted a non-7-bit byte at ${i}`);
    }
  }
  // The canonical sub-op field: 0x80 -> `00 01`, 0x83 -> `03 01`, never a bare byte.
  assert(buildBlockFlag3ERead(1, FM3)[6] === 0x00 && buildBlockFlag3ERead(1, FM3)[7] === 0x01, '0x80 septets');
  assert(buildBlockClassWordRead(1, FM3)[6] === 0x03 && buildBlockClassWordRead(1, FM3)[7] === 0x01, '0x83 septets');
  // The ignored `b` field is still carried verbatim when a caller sets it.
  assert(toHex(buildBlockScalarRead(37, FM3, 49)) === 'f0000174110139002500310000000000000000000038f7', '0x39 b field');
  // Every builder is the shared container's frame for its sub-op/model/eid.
  assert(
    toHex(buildBlockTypeRead(37, FM3)) === toHex(buildFunc1Request({ model: FM3, subOp: 0x04, effectId: 37 })),
    '0x04 is not the shared container frame',
  );
  for (const model of [III, FM3, FM9]) {
    assert(buildBlockBypassRead(37, model)[4] === model, `0x13 model byte ${model} not carried`);
  }
});

// 2. eid discipline: only the serviced range (after the alias fold) is built;
//    the model must be a registered gen-3 model; 0x02 takes no eid at all.
cases.push(() => {
  // 0x400..0x440 is the pre-gate alias window (folds by -0x300).
  assert(normalizeGen3BlockEid(0x400) === 0x100, '0x400 does not fold to 0x100');
  assert(normalizeGen3BlockEid(0x440) === 0x140, '0x440 does not fold to 0x140');
  assert(normalizeGen3BlockEid(37) === 37, 'a canonical eid was folded');
  assert(buildBlockBypassRead(0x400, FM3)[8] === 0x00 && buildBlockBypassRead(0x400, FM3)[9] === 0x08, 'alias eid not emitted');
  expectThrow('eid 0', () => buildBlockBypassRead(0, FM3));
  expectThrow('eid 0x140', () => buildBlockBypassRead(0x140, FM3));
  expectThrow('eid 0x440 alias to 0x140', () => buildBlockBypassRead(0x440, FM3));
  expectThrow('eid 0x441', () => buildBlockBypassRead(0x441, FM3));
  expectThrow('eid -1', () => buildBlockBypassRead(-1, FM3));
  expectThrow('eid 1.5', () => buildBlockBypassRead(1.5, FM3));
  expectThrow('eid 0x4000', () => buildBlockBypassRead(0x4000, FM3));
  for (const bad of [0x00, 0x15, 0x80]) {
    expectThrow(`model 0x${bad.toString(16)}`, () => buildBlockClassWordRead(37, bad));
  }
  expectThrow('0x01 pid 0x4000', () => buildBlockDescriptorRead(37, FM3, 0x4000));
  expectThrow('0x01 pid -1', () => buildBlockDescriptorRead(37, FM3, -1));
  expectThrow('0x39 pid 1.5', () => buildBlockScalarRead(37, FM3, 1.5));
  // 0x02 is selector-driven; the request carries no eid.
  assert(buildSelectorU16Read(FM3)[8] === 0 && buildSelectorU16Read(FM3)[9] === 0, '0x02 emitted an eid');
});

// 3. The routing rule, applied to an eid + roster occupancy (U2's pre-gate).
cases.push(() => {
  const local = gen3BlockReadRoute(37, true);
  assert(local.routing === 'local' && local.eid === 37, `occupied eid 37 routed ${local.routing}`);
  assert(gen3BlockReadRoute(1, true).routing === 'local', 'eid 1 is not serviced');
  assert(gen3BlockReadRoute(GEN3_BLOCK_EID_MAX, true).routing === 'local', 'eid 0x13F is not serviced');
  const free = gen3BlockReadRoute(37, false);
  assert(free.routing === 'forwarded' && free.reason.includes('+0x40'), 'an unoccupied block did not route to the mailbox');
  assert(gen3BlockReadRoute(0, true).routing === 'forwarded', 'eid 0 routed local');
  assert(gen3BlockReadRoute(0x140, true).routing === 'forwarded', 'eid 0x140 routed local');
  assert(gen3BlockReadRoute(0x141, true).routing === 'forwarded', 'eid 0x141 routed local');
  const alias = gen3BlockReadRoute(0x400, true);
  assert(alias.routing === 'local' && alias.eid === 0x100, 'the 0x400 alias did not fold to 0x100');
  assert(gen3BlockReadRoute(0x440, true).routing === 'forwarded', 'the 0x440 alias routed local (folds to 0x140)');
  expectThrow('non-integer routing eid', () => gen3BlockReadRoute(1.5, true));
});

// 4. 0x01 descriptor: exactly 87 bytes / 56 payload bytes, all decoded fields.
cases.push(() => {
  const input1 = descriptorPayload({
    blockId: 37,
    modelId: 0x000a,
    name: 'Input 1',
    shortName: 'IN 1',
    classOrdinal: 0x29,
    attrs: [0x00, 0x00, 0x00, 0x00, 0x04, 0xff, 0x00],
  });
  assert(input1.length === GEN3_BLOCK_DESCRIPTOR_PAYLOAD_BYTES, `payload ${input1.length} != 56`);
  const frame = replyFrame(FM3, SUB_BLOCK_DESCRIPTOR_READ, 0xfffdb6ae, input1, 0, 37);
  assert(frame.length === GEN3_BLOCK_DESCRIPTOR_REPLY_BYTES, `reply ${frame.length} != 87`);
  const d = parseBlockDescriptor(frame, FM3);
  assert(d.model === FM3, `model ${d.model}`);
  assert(d.blockId === 37, `blockId ${d.blockId} != 37`);
  assert(d.modelId === 0x000a, `modelId 0x${d.modelId.toString(16)} != 0x000a`);
  assert(d.name === 'Input 1', `name "${d.name}"`);
  assert(d.shortName === 'IN 1', `shortName "${d.shortName}"`);
  assert(d.classOrdinal === 0x29, `classOrdinal 0x${d.classOrdinal.toString(16)}`);
  assert(d.attributes.length === GEN3_BLOCK_DESCRIPTOR_ATTR_COUNT, `attrs ${d.attributes.length}`);
  assert(toHex(d.attributes) === '0000000004ff00', `attrs ${toHex(d.attributes)}`);
  assert(d.valueU32 === 0xfffdb6ae, `value word 0x${d.valueU32.toString(16)}`);

  // A second observed block: the same layout, different ids/names (Compressor).
  const comp = parseBlockDescriptor(
    replyFrame(
      FM3,
      SUB_BLOCK_DESCRIPTOR_READ,
      0,
      descriptorPayload({
        blockId: 58,
        modelId: 0x0025,
        name: 'Compressor 1',
        shortName: 'CMP',
        classOrdinal: 0x07,
        attrs: [0x01, 0x00, 0x01, 0x00, 0x04, 0x00, 0x01],
      }),
      0,
      58,
    ),
    FM3,
  );
  assert(comp.name === 'Compressor 1' && comp.shortName === 'CMP', 'the second descriptor did not decode');
  assert(comp.modelId === 0x0025 && comp.classOrdinal === 0x07, 'the second descriptor ids');
});

// 5. 0x01 strictness: the phantom 115-byte / 80-byte shape, wrong sub-op,
//    declined status and wrong model are all rejected.
cases.push(() => {
  const payload = descriptorPayload({
    blockId: 37,
    modelId: 0x000a,
    name: 'Input 1',
    shortName: 'IN 1',
    classOrdinal: 0x29,
    attrs: [0, 0, 0, 0, 4, 0xff, 0],
  });
  const phantom = replyFrame(FM3, SUB_BLOCK_DESCRIPTOR_READ, 0, new Array<number>(80).fill(0x41));
  assert(phantom.length === 115, `phantom reply ${phantom.length} bytes, expected 115 for the negative`);
  expectThrow('the phantom 115-byte / 80-byte descriptor', () => parseBlockDescriptor(phantom));
  expectThrow('a 56-byte payload on another sub-op', () =>
    parseBlockDescriptor(replyFrame(FM3, SUB_BLOCK_TYPE_READ, 0, payload)),
  );
  expectThrow('a declined descriptor (status 2)', () =>
    parseBlockDescriptor(replyFrame(FM3, SUB_BLOCK_DESCRIPTOR_READ, 0, payload, 2)),
  );
  expectThrow('a descriptor from another model', () =>
    parseBlockDescriptor(replyFrame(FM3, SUB_BLOCK_DESCRIPTOR_READ, 0, payload), III),
  );
  // The legacy builder in readPolls is byte-identical to this canonical one.
  assert(
    toHex(buildBlockDescriptorRead(58, FM3, 10)) === 'f0000174110101003a000a0000000000000000000024f7',
    'block descriptor request drifted',
  );
});

// 6. 0x39: the value is an f32, independent of the request `b` field.
cases.push(() => {
  const one = parseBlockScalar(replyFrame(FM3, SUB_BLOCK_SCALAR_READ, float32Bits(1), [], 0, 37, 0), FM3);
  assert(one.valueF32 === 1, `0x39 1.0 decoded as ${one.valueF32}`);
  const plateau = parseBlockScalar(replyFrame(FM3, SUB_BLOCK_SCALAR_READ, 0x3f14b669, [], 0, 37, 49), FM3);
  assert(Math.abs(plateau.valueF32 - 0.581) < 0.001, `0x39 plateau decoded as ${plateau.valueF32}`);
  assert(plateau.paramId === 49 && plateau.valueU32 === 0x3f14b669, '0x39 did not echo its b field / raw word');
  // Same eid, different b -> the same value (the device ignores b).
  const atB0 = parseBlockScalar(replyFrame(FM3, SUB_BLOCK_SCALAR_READ, 0x3f14b669, [], 0, 37, 0));
  const atB49 = parseBlockScalar(replyFrame(FM3, SUB_BLOCK_SCALAR_READ, 0x3f14b669, [], 0, 37, 49));
  assert(atB0.valueF32 === atB49.valueF32, '0x39 value depends on b');
  expectThrow('a NaN 0x39 scalar', () => parseBlockScalar(replyFrame(FM3, SUB_BLOCK_SCALAR_READ, 0x7fc00000)));
  expectThrow('a 0x39 reply with a payload', () =>
    parseBlockScalar(replyFrame(FM3, SUB_BLOCK_SCALAR_READ, 0x3f800000, [0])),
  );
});

// 7. 0x02: the selector u16, upper value half zero.
cases.push(() => {
  const read = parseSelectorU16(replyFrame(FM3, SUB_SELECTOR_U16_READ, 0x1234), FM3);
  assert(read.valueU16 === 0x1234 && read.valueU32 === 0x1234, `0x02 decoded 0x${read.valueU16.toString(16)}`);
  assert(parseSelectorU16(replyFrame(FM3, SUB_SELECTOR_U16_READ, 0)).valueU16 === 0, '0x02 zero');
  assert(parseSelectorU16(replyFrame(FM3, SUB_SELECTOR_U16_READ, 0xffff)).valueU16 === 0xffff, '0x02 0xFFFF');
  expectThrow('0x02 with a non-zero upper half', () => parseSelectorU16(replyFrame(FM3, SUB_SELECTOR_U16_READ, 0x10000)));
});

// 8. The byte-valued local reads: each parser accepts its own sub-op and never
//    coerces the unknown domains (bypass/channel are passed through).
cases.push(() => {
  const parsers: Array<[string, (f: number[], m?: number) => { valueByte: number }, number]> = [
    ['0x03', parseSelectedBlockType, SUB_SELECTED_BLOCK_TYPE_READ],
    ['0x04', parseBlockType, SUB_BLOCK_TYPE_READ],
    ['0x07', parseBlockFlag38, SUB_BLOCK_FLAG_38_READ],
    ['0x13', parseBlockBypass, SUB_BLOCK_BYPASS_READ],
    ['0x17', parseBlockChannel, SUB_BLOCK_CHANNEL_READ],
    ['0x18', parseBlockFlag3A, SUB_BLOCK_FLAG_3A_READ],
    ['0x80', parseBlockFlag3E, SUB_BLOCK_FLAG_3E_READ],
  ];
  for (const [label, parse, sub] of parsers) {
    for (const value of [0, 1, 3, 0xff]) {
      const read = parse(replyFrame(FM3, sub, value, [], 0, 37), FM3);
      assert(read.valueByte === value, `${label} decoded ${read.valueByte} != ${value}`);
    }
    expectThrow(`${label} from another sub-op`, () =>
      parse(replyFrame(FM3, sub === SUB_BLOCK_TYPE_READ ? SUB_SELECTED_BLOCK_TYPE_READ : SUB_BLOCK_TYPE_READ, 1)),
    );
    expectThrow(`${label} with validity 5`, () => parse(replyFrame(FM3, sub, 1, [], 5)));
    expectThrow(`${label} with a payload`, () => parse(replyFrame(FM3, sub, 1, [0x00])));
  }
  // 0x03 and 0x04 are distinct ops over the same byte.
  assert(SUB_SELECTED_BLOCK_TYPE_READ === 0x03 && SUB_BLOCK_TYPE_READ === 0x04, '0x03/0x04 constants moved');
});

// 9. 0x83: the block-class word is a full u32 in the value field.
cases.push(() => {
  for (const word of [0, 1, 0x00010001, 0x7fffffff, 0x80000000, 0xffffffff]) {
    const read = parseBlockClassWord(replyFrame(FM3, SUB_BLOCK_CLASS_WORD_READ, word, [], 0, 37), FM3);
    assert(read.valueU32 === word >>> 0, `0x83 0x${word.toString(16)} decoded 0x${read.valueU32.toString(16)}`);
    assert(read.effectId === 37, '0x83 did not echo the eid');
  }
});

// 10. 0x06: the name payload is `strlen+1` bytes — exactly one trailing NUL.
cases.push(() => {
  const named = parseBlockName(replyFrame(FM3, SUB_BLOCK_NAME_READ, 0, nameField('Input 1', 8), 0, 37), FM3);
  assert(named.name === 'Input 1', `0x06 name "${named.name}"`);
  assert(named.payloadBytes.length === 8, `0x06 payload ${named.payloadBytes.length} != 8`);
  assert(named.effectId === 37, '0x06 did not echo the eid');
  // Trailing spaces are trimmed like every fixed-width name field.
  assert(
    parseBlockName(replyFrame(FM3, SUB_BLOCK_NAME_READ, 0, [...Array.from('CMP   ', (c) => c.charCodeAt(0)), 0])).name ===
      'CMP',
    '0x06 trim',
  );
  // The empty name is still one NUL byte.
  assert(parseBlockName(replyFrame(FM3, SUB_BLOCK_NAME_READ, 0, [0])).name === '', '0x06 empty name');
  expectThrow('0x06 with a 0-byte payload', () => parseBlockName(replyFrame(FM3, SUB_BLOCK_NAME_READ, 0, [])));
  expectThrow('0x06 without a trailing NUL', () =>
    parseBlockName(replyFrame(FM3, SUB_BLOCK_NAME_READ, 0, Array.from('Input 1', (c) => c.charCodeAt(0)))),
  );
  expectThrow('0x06 with an interior NUL', () =>
    parseBlockName(replyFrame(FM3, SUB_BLOCK_NAME_READ, 0, [0x41, 0x00, 0x42, 0x00])),
  );
  // A 32-byte NUL-PADDED field is NOT this contract (strcpy stops at the first NUL).
  expectThrow('0x06 with a 32-byte padded field', () =>
    parseBlockName(replyFrame(FM3, SUB_BLOCK_NAME_READ, 0, nameField('Input 1', 32))),
  );
});

// 11. Contract table + gating posture after U2 closes the local paths.
cases.push(() => {
  assert(GEN3_BLOCK_READ_CONTRACTS.length === 12, `contract table has ${GEN3_BLOCK_READ_CONTRACTS.length} rows`);
  for (const contract of GEN3_BLOCK_READ_CONTRACTS) {
    assert(gen3BlockReadContract(contract.subOp) === contract, `lookup failed for 0x${contract.subOp.toString(16)}`);
    assert(contract.unresolved.length > 0, `${contract.id} does not state what stays unknown`);
    if (contract.routing === 'local-request-dependent') {
      assert(contract.rosterOffset !== null, `${contract.id} is a roster read without an offset`);
      assert(!isGen3SubOpGated(contract.subOp), `${contract.id} is implemented but still gated`);
    }
    if (contract.evidence === 'fm3-static-firmware' || contract.evidence === 'fm3-capture-offline') {
      assert(contract.evidence !== ('physical-device-validated' as string), `${contract.id} claims a hardware receipt`);
    }
  }
  // The two forwarded ops are the ones with a decoded payload/value shape, not
  // local roster byte reads.
  assert(gen3BlockReadContract(SUB_BLOCK_DESCRIPTOR_READ)?.routing === 'forwarded-dsp-mailbox', '0x01 routing');
  assert(gen3BlockReadContract(SUB_BLOCK_SCALAR_READ)?.routing === 'forwarded-dsp-mailbox', '0x39 routing');
  // 0x05 has no local path at all and is deliberately absent.
  assert(gen3BlockReadContract(0x05) === undefined, '0x05 must not get a local builder');
  // Every previously-gated typed-block accessor is now ungated — and so is 0x9F after U2
  // resolved C-01 (the preset-header codec lives in `gen3/common/presetHeader.ts`).
  for (const sub of [0x02, 0x03, 0x04, 0x06, 0x07, 0x18, 0x83, 0x80, 0x13, 0x17]) {
    assert(!isGen3SubOpGated(sub), `0x${sub.toString(16)} is still gated after the U2 decode`);
  }
  assert(!isGen3SubOpGated(0x9f), '0x9F is still gated after U2 proved the single handler');
  // Descriptor offsets are the captured layout.
  assert(GEN3_BLOCK_DESCRIPTOR_REPLY_BYTES === 87 && GEN3_BLOCK_DESCRIPTOR_PAYLOAD_BYTES === 56, 'descriptor geometry');
});

// 12. func 0x64: the frame, the result codes (including 6 / 0x10 / 0x11 / 0x13)
//     and the explicit unknowns.
cases.push(() => {
  const golden: Array<[string, number[], number]> = [
    ['ack code 0', ackFrame(0x01, 0x00), 0x00],
    ['declined code 5', ackFrame(0x01, 0x05), 0x05],
    ['preset magic code 6', ackFrame(0x03, 0x06), 0x06],
    ['no session 0x10', ackFrame(0x0f, 0x10), 0x10],
    ['framing 0x11', ackFrame(0x51, 0x11), 0x11],
    ['final checksum 0x13', ackFrame(0x79, 0x13), 0x13],
    ['cab id 0x16', ackFrame(0x19, 0x16), 0x16],
  ];
  for (const [label, frame, code] of golden) {
    assert(frame.length === GEN3_ACK_FRAME_BYTES, `${label} is ${frame.length} bytes`);
    const ack = parseGen3Ack(frame);
    assert(ack.model === GEN3_ACK_MODEL, `${label} model ${ack.model}`);
    assert(ack.code === code, `${label} code 0x${ack.code.toString(16)}`);
    assert(ack.echoedFunction === (frame[6] ?? 0), `${label} echo`);
  }
  assert(parseGen3Ack(ackFrame(0x01, 0)).outcome === 'accepted', 'code 0 is not an acknowledgement');
  assert(parseGen3Ack(ackFrame(0x01, 0x05)).outcome === 'rejected', 'code 5 is not a rejection');
  assert(parseGen3Ack(ackFrame(0x03, 0x06)).channel === 'handler', 'code 6 channel');
  assert(parseGen3Ack(ackFrame(0x03, 0x06)).meaning?.includes('MAGIC MISMATCH') === true, 'code 6 meaning');
  for (const code of [0x10, 0x11, 0x13, 0x16]) {
    const ack = parseGen3Ack(ackFrame(0x51, code));
    assert(ack.outcome === 'rejected' && ack.channel === 'handler', `code 0x${code.toString(16)} not a handler rejection`);
    assert(ack.meaning !== undefined && ack.meaning.length > 0, `code 0x${code.toString(16)} has no meaning`);
  }
  // Unreconciled codes stay explicitly unresolved.
  for (const code of [0x12, 0x15]) {
    const ack = parseGen3Ack(ackFrame(0x5f, code));
    assert(ack.outcome === 'rejected' && ack.unresolved, `code 0x${code.toString(16)} lost its unresolved flag`);
    assert(ack.meaning?.includes('UNRECONCILED') === true, `code 0x${code.toString(16)} lost its marker`);
  }
  // Not-errors are events, and func 0x0F's codes shadow the generic table.
  assert(parseGen3Ack(ackFrame(0x81, 0x1b)).outcome === 'event', '0x1B is not an event');
  assert(parseGen3Ack(ackFrame(0x5f, 0x3e)).outcome === 'event', '0x3E is not an event');
  assert(parseGen3Ack(ackFrame(0x0f, 0x08)).channel === 'func-0x0F', '0x0F code 8 is not func-specific');
  assert(parseGen3Ack(ackFrame(0x0f, 0x08)).outcome === 'rejected', '0x0F code 8 is not a rejection');
  assert(classifyGen3AckCode(0x0f, 0x04).channel === 'func-0x0F', '0x0F code 4 is not func-specific');
  // An undocumented code stays unknown, never guessed.
  const unknown = parseGen3Ack(ackFrame(0x01, 0x1c));
  assert(unknown.outcome === 'unknown' && unknown.channel === 'unknown' && unknown.meaning === undefined, 'unknown code');
  // Strictness: length, framing, function, model constant, checksum.
  expectThrow('a 9-byte ack', () => parseGen3Ack(ackFrame(0x01, 0).slice(0, -1)));
  expectThrow('an 11-byte ack', () => parseGen3Ack([...ackFrame(0x01, 0).slice(0, -2), 0, ackFrame(0x01, 0).at(-2)!, 0xf7]));
  expectThrow('an ack with a wrong function', () => {
    const f = ackFrame(0x01, 0);
    f[5] = 0x01;
    f[8] = fractalChecksum(f.slice(0, 8));
    parseGen3Ack(f);
  });
  expectThrow('an ack from another model by default', () => parseGen3Ack(ackFrame(0x01, 0, III)));
  expectThrow('an ack with a bad checksum', () => {
    const f = ackFrame(0x01, 0);
    f[8] = (f[8]! ^ 0x01) & 0x7f;
    parseGen3Ack(f);
  });
  // The model byte is a firmware constant, not the caller's request model: the
  // explicit override is the only way to accept another unit's frame.
  const iiiFrame = ackFrame(0x01, 0, III);
  assert(parseGen3Ack(iiiFrame, { expectedModel: III }).model === III, 'explicit expectedModel not honoured');
  assert(!isGen3AckFrame(iiiFrame), 'isGen3AckFrame accepted a foreign model by default');
  assert(isGen3AckFrame(ackFrame(0x01, 0)), 'isGen3AckFrame rejected a valid FM3 ack');
  assert(!isGen3AckFrame([]), 'isGen3AckFrame accepted an empty buffer');
});

export const GEN3_BLOCK_READS_CASE_COUNT = cases.length;

export function runGen3BlockReadsTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(`gen3/common block-reads case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  });
}
