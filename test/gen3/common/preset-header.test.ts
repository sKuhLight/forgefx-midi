/**
 * `0x9F` PRESET-HEADER READ — the codec Worker U2 round 2 unblocked.
 *
 * Contract source: `firmware-analysis/round2/05-SUB-9F-DUAL-ROLE.md` — the
 * instruction-exact decode of `0xC441BF18` -> `FUN_c441cbe0`:
 *
 *   request   23 B, sub `1F 01`, value = slot 0..0x1FF, len 0
 *   reply     payloadLen ALWAYS 0x130 (304 B):
 *               +0x00 u32 slot | +0x04 u32 0 | +0x08 u32 decodedWord0 (UNKNOWN)
 *               +0x0C u32 0 | +0x10 char[32] name | +0x30 byte[256] decoded (UNKNOWN names)
 *
 * The reply-length check pins the reconciliation: the round-2 prose's "242 B"
 * is `23 + 219`, which cannot carry 0x130 bytes. The campaign's validated
 * length law (`23 + ceil(plen*8/7)`) makes this 371 B, matching the canonical
 * spec's `response_grammar.total_bytes`. 242 is kept only as the named
 * `GEN3_PRESET_HEADER_U2_QUOTED_REPLY_BYTES` constant.
 */
import { fractalChecksum } from '../../../src/shared/checksum.js';
import { encode14 } from '../../../src/shared/septet16.js';
import { pack5Septet32 } from '../../../src/shared/septet32.js';
import { encodeSeptetStream, septetStreamLength } from '../../../src/shared/septetStream.js';
import { parseFunc1Reply } from '../../../src/gen3/common/container.js';
import {
  GEN3_PRESET_HEADER_CONTRACT,
  GEN3_PRESET_HEADER_DECODED_BYTES,
  GEN3_PRESET_HEADER_DECODED_OFFSET,
  GEN3_PRESET_HEADER_DECODED_WORD_OFFSET,
  GEN3_PRESET_HEADER_ERRORS,
  GEN3_PRESET_HEADER_NAME_OFFSET,
  GEN3_PRESET_HEADER_PAYLOAD_BYTES,
  GEN3_PRESET_HEADER_REPLY_BYTES,
  GEN3_PRESET_HEADER_RESERVED0_OFFSET,
  GEN3_PRESET_HEADER_RESERVED1_OFFSET,
  GEN3_PRESET_HEADER_SLOT_COUNT,
  GEN3_PRESET_HEADER_SLOT_OFFSET,
  GEN3_PRESET_HEADER_U2_QUOTED_REPLY_BYTES,
  GEN3_PRESET_HEADER_WIRE_SEPTETS,
  SUB_PRESET_HEADER_READ,
  buildPresetHeaderRead,
  describePresetHeaderStatus,
  gen3PresetHeaderErrorName,
  parsePresetHeader,
} from '../../../src/gen3/common/presetHeader.js';
import { isGen3SubOpGated, gen3TelemetryOp } from '../../../src/gen3/common/telemetry.js';

const III = 0x10;
const FM3 = 0x11;
const FM9 = 0x12;
const VP4 = 0x14;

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

function writeU32LE(out: Uint8Array, offset: number, value: number): void {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
  out[offset + 2] = (value >>> 16) & 0xff;
  out[offset + 3] = (value >>> 24) & 0xff;
}

/** One 32-byte name field, NUL-padded ASCII. */
function nameField(name: string): Uint8Array {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < Math.min(bytes.length, name.length); i++) bytes[i] = name.charCodeAt(i) & 0x7f;
  return bytes;
}

/** A full 0x130-byte preset-header payload. */
function headerPayload(slot: number, name: string, decodedWord0: number, tailSeed = 0x40): Uint8Array {
  const payload = new Uint8Array(GEN3_PRESET_HEADER_PAYLOAD_BYTES);
  writeU32LE(payload, GEN3_PRESET_HEADER_SLOT_OFFSET, slot);
  writeU32LE(payload, GEN3_PRESET_HEADER_RESERVED0_OFFSET, 0);
  writeU32LE(payload, GEN3_PRESET_HEADER_DECODED_WORD_OFFSET, decodedWord0);
  writeU32LE(payload, GEN3_PRESET_HEADER_RESERVED1_OFFSET, 0);
  payload.set(nameField(name), GEN3_PRESET_HEADER_NAME_OFFSET);
  for (let i = 0; i < GEN3_PRESET_HEADER_DECODED_BYTES; i++) {
    payload[GEN3_PRESET_HEADER_DECODED_OFFSET + i] = (tailSeed + i) & 0xff;
  }
  return payload;
}

/** One func-1 reply: F0 00 01 74 model 01 | sub | eid | pid | value | status | len | payload | cs F7. */
function replyFrame(
  model: number,
  subOp: number,
  value: number,
  payload: Uint8Array,
  status = 0,
): number[] {
  const body = [
    0xf0, 0x00, 0x01, 0x74, model, 0x01,
    ...encode14(subOp),
    0x00, 0x00, // effect id echo
    0x00, 0x00, // param id echo
    ...pack5Septet32(value),
    ...encode14(status),
    ...encode14(payload.length),
    ...encodeSeptetStream(payload),
  ];
  return [...body, fractalChecksum(body), 0xf7];
}

const cases: Array<() => void> = [];

// 1. The request: 23 B, sub `1F 01`, the slot in the 5-septet value field, no default model.
cases.push(() => {
  const golden: Array<[string, number[], string]> = [
    ['0x9F slot 0', buildPresetHeaderRead(0, FM3), 'f000017411011f01000000000000000000000000000bf7'],
    ['0x9F slot 0x100', buildPresetHeaderRead(0x100, FM3), 'f000017411011f010000000000020000000000000009f7'],
    ['0x9F slot 0x1FF', buildPresetHeaderRead(0x1ff, FM3), 'f000017411011f01000000007f030000000000000077f7'],
  ];
  for (const [label, frame, want] of golden) {
    assert(frame.length === 23, `${label} request is ${frame.length} bytes, not 23`);
    assert(toHex(frame) === want, `${label} request ${toHex(frame)} != contract ${want}`);
    assert(frame[6] === 0x1f && frame[7] === 0x01, `${label} does not carry the 7-bit-trap sub 1F 01`);
    assert(frame[6] !== 0x9f, `${label} emitted a bare 0x9F byte`);
    for (let i = 1; i < frame.length - 1; i++) {
      assert(frame[i]! <= 0x7f, `${label} emitted a non-7-bit byte at ${i}`);
    }
  }
  // The slot is the value field (bytes 12..16), little-endian septets.
  const slot = buildPresetHeaderRead(0x1ff, FM3);
  assert(slot[12] === 0x7f && slot[13] === 0x03 && slot[14] === 0x00, 'the slot is not in the value field');
  for (const model of [III, FM3, FM9]) {
    assert(buildPresetHeaderRead(3, model)[4] === model, `model byte ${model} was not emitted verbatim`);
  }
  // C13: VP4 is its own fn-1 plane (no sub-op), so the 0x9F header read refuses it.
  expectThrow('0x9F on VP4', () => buildPresetHeaderRead(3, VP4));
  assert(toHex(GEN3_PRESET_HEADER_WIRE_SEPTETS) === '1f01', 'wire septets changed');
});

// 2. Slot bounds and the model gate — no default device, no clamping.
cases.push(() => {
  expectThrow('slot 0x200', () => buildPresetHeaderRead(GEN3_PRESET_HEADER_SLOT_COUNT, FM3));
  expectThrow('slot -1', () => buildPresetHeaderRead(-1, FM3));
  expectThrow('slot 1.5', () => buildPresetHeaderRead(1.5, FM3));
  expectThrow('slot NaN', () => buildPresetHeaderRead(Number.NaN, FM3));
  for (const model of [0x15, 0x14, 0x00, 0x7f]) {
    expectThrow(`model 0x${model.toString(16)}`, () => buildPresetHeaderRead(0, model));
  }
});

// 3. The reply round-trips: every field at its documented offset, the tail raw.
cases.push(() => {
  const payload = headerPayload(0x123, 'Brown Sound', 0x89abcdef);
  const frame = replyFrame(FM3, SUB_PRESET_HEADER_READ, 0, payload);
  assert(frame.length === 371, `0x9F reply is ${frame.length} bytes, not the length law's 371`);
  assert(frame.length === GEN3_PRESET_HEADER_REPLY_BYTES, 'the reply geometry constant disagrees with the wire');
  const parsed = parseFunc1Reply(frame);
  assert(parsed.payloadLength === 0x130, `declared payload ${parsed.payloadLength}`);
  assert(parsed.payloadBytes.length === 0x130, `unpacked payload ${parsed.payloadBytes.length}`);
  assert(septetStreamLength(0x130) === 348, 'the 0x130 septet count changed');

  const header = parsePresetHeader(frame, FM3, 0x123);
  assert(header.model === FM3, `model ${header.model}`);
  assert(header.slot === 0x123, `slot ${header.slot}`);
  assert(header.reserved0 === 0 && header.reserved1 === 0, 'reserved words are not zero');
  assert(header.decodedWord0 === 0x89abcdef, `decodedWord0 ${header.decodedWord0.toString(16)}`);
  assert(header.name === 'Brown Sound', `name "${header.name}"`);
  assert(header.decodedBytes.length === 0x100, `tail is ${header.decodedBytes.length} bytes`);
  assert(header.decodedBytes[0] === 0x40, `tail[0] ${header.decodedBytes[0]}`);
  assert(header.decodedBytes[0xff] === ((0x40 + 0xff) & 0xff), 'tail[last] changed');
  // Byte-for-byte: the tail is exactly payload +0x30..+0x130, never shifted.
  for (let i = 0; i < 0x100; i++) {
    assert(header.decodedBytes[i] === payload[GEN3_PRESET_HEADER_DECODED_OFFSET + i], `tail byte ${i} moved`);
  }
  assert(header.valueU32 === 0, `value ${header.valueU32}`);
  assert(header.status === 0, `status ${header.status}`);

  // A foreign-model reply is rejected when a model is supplied.
  expectThrow('a reply from another model', () => parsePresetHeader(frame, III));
  // An empty name decodes to '' without touching the tail.
  const empty = parsePresetHeader(replyFrame(FM3, SUB_PRESET_HEADER_READ, 0, headerPayload(0, '', 0)));
  assert(empty.name === '', `an empty name decoded as "${empty.name}"`);
});

// 4. Strictness: handler errors, reserved words, echoed slot, wrong length / sub.
cases.push(() => {
  const payload = headerPayload(7, 'Test', 0);
  expectThrow('validity 5 (slot range)', () => parsePresetHeader(replyFrame(FM3, SUB_PRESET_HEADER_READ, 0, payload, 5)));
  expectThrow('validity 6 (slot magic)', () => parsePresetHeader(replyFrame(FM3, SUB_PRESET_HEADER_READ, 0, payload, 6)));
  expectThrow('validity 1 (dispatcher)', () => parsePresetHeader(replyFrame(FM3, SUB_PRESET_HEADER_READ, 0, payload, 1)));
  assert(gen3PresetHeaderErrorName(GEN3_PRESET_HEADER_ERRORS.SLOT_RANGE)?.includes('0..0x1FF') === true, 'error 5 name');
  assert(gen3PresetHeaderErrorName(GEN3_PRESET_HEADER_ERRORS.SLOT_MAGIC)?.includes('magic') === true, 'error 6 name');
  assert(describePresetHeaderStatus(5).includes('slot'), 'the status description lost the handler meaning');

  // A nonzero reserved word is not the proven layout.
  const badReserved0 = headerPayload(7, 'Test', 0);
  writeU32LE(badReserved0, GEN3_PRESET_HEADER_RESERVED0_OFFSET, 1);
  expectThrow('reserved +0x04', () => parsePresetHeader(replyFrame(FM3, SUB_PRESET_HEADER_READ, 0, badReserved0)));
  const badReserved1 = headerPayload(7, 'Test', 0);
  writeU32LE(badReserved1, GEN3_PRESET_HEADER_RESERVED1_OFFSET, 1);
  expectThrow('reserved +0x0C', () => parsePresetHeader(replyFrame(FM3, SUB_PRESET_HEADER_READ, 0, badReserved1)));

  // The payload slot echo must agree with the request when it is supplied.
  const frame = replyFrame(FM3, SUB_PRESET_HEADER_READ, 0, payload);
  expectThrow('echoed slot mismatch', () => parsePresetHeader(frame, FM3, 8));
  expectThrow('expected slot 0x200', () => parsePresetHeader(frame, FM3, 0x200));
  // ...and an out-of-contract echoed slot is rejected even without an expectation.
  const badSlot = headerPayload(0x200, 'Test', 0);
  expectThrow('echoed slot 0x200', () => parsePresetHeader(replyFrame(FM3, SUB_PRESET_HEADER_READ, 0, badSlot)));

  // Wrong sub-op, wrong declared payload length, truncated frame.
  expectThrow('0x9F parsed as 0x2A', () => parsePresetHeader(replyFrame(FM3, 0x2a, 0, payload)));
  expectThrow('a short 32-byte payload', () =>
    parsePresetHeader(replyFrame(FM3, SUB_PRESET_HEADER_READ, 0, payload.slice(0, 32))),
  );
  const truncated = frame.slice(0, -2);
  expectThrow('a truncated 0x9F frame', () => parsePresetHeader(truncated));
});

// 5. The contract table + gate posture: implemented, ungated, still not telemetry.
cases.push(() => {
  assert(GEN3_PRESET_HEADER_CONTRACT.id === 'func:0x01/sub:0x9F', `contract id ${GEN3_PRESET_HEADER_CONTRACT.id}`);
  assert(GEN3_PRESET_HEADER_CONTRACT.requestBytes === 23, 'request geometry changed');
  assert(GEN3_PRESET_HEADER_CONTRACT.replyBytes === 371, 'reply geometry changed');
  assert(GEN3_PRESET_HEADER_CONTRACT.payloadBytes === 0x130, 'payload geometry changed');
  assert(GEN3_PRESET_HEADER_CONTRACT.evidence === 'fm3-static-firmware', 'the evidence class was upgraded');
  assert(
    GEN3_PRESET_HEADER_CONTRACT.validatedModels.length === 1 && GEN3_PRESET_HEADER_CONTRACT.validatedModels[0] === FM3,
    'the contract claims a model beyond FM3',
  );
  assert(GEN3_PRESET_HEADER_CONTRACT.unresolved.length === 2, 'the unknowns are no longer explicit');
  // The 242 in the round-2 prose stays visible but is NOT a wire geometry.
  assert(GEN3_PRESET_HEADER_U2_QUOTED_REPLY_BYTES === 242, 'the quoted round-2 number changed');
  assert(GEN3_PRESET_HEADER_U2_QUOTED_REPLY_BYTES !== GEN3_PRESET_HEADER_REPLY_BYTES, '242 was silently adopted');

  assert(!isGen3SubOpGated(0x9f), '0x9F is still gated after U2 resolved C-01');
  assert(gen3TelemetryOp(0x9f) === undefined, '0x9F leaked into GEN3_TELEMETRY_OPS');
});

export const GEN3_PRESET_HEADER_CASE_COUNT = cases.length;

export function runGen3PresetHeaderTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(`gen3/common preset-header case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  });
}
