/**
 * Gen-3 `func 0x01 sub 0x9F` — the PRESET HEADER read (wire `1F 01`), built on
 * the canonical shared func-1 container (`./container.ts`).
 *
 * Contract: Worker U2, round 2, `firmware-analysis/round2/05-SUB-9F-DUAL-ROLE.md`,
 * instruction-exact decode of the fn-1 local case `0xC441BF18` ->
 * `FUN_c441cbe0`, plus the whole-image reply-length-store census.
 *
 *   request   23 B: sub `0x9F` (`1F 01` — two septets, never a bare `9F` byte),
 *             eid/pid 0, value = preset slot 0..0x1FF, len 0
 *   reply     payloadLen is ALWAYS `0x130` (304 B):
 *               +0x00 u32 slot            (the request slot, echoed)
 *               +0x04 u32 0               (handler writes a literal zero)
 *               +0x08 u32 decodedWord0    (checksum / version / length — UNKNOWN)
 *               +0x0C u32 0               (handler writes a literal zero)
 *               +0x10 char[32] name       (flash base+8)
 *               +0x30 byte[256] decoded   (run-time Huffman decode; field names UNKNOWN)
 *   errors     handler 5 = slot outside 0..0x1FF;
 *              handler 6 = slot magic mismatch (u16 at slot*0x4000+base+2 != 0xAA55)
 *
 * THE ONE 0x9F HANDLER. U2 proved there is exactly one local handler and one
 * reply length on FM3 fw13.00-beta-3; no branch can return `0x220`, and no
 * handler in the image stores `0x220`/`0x2B0`. The "cab/IR bank record via
 * `sub 0x9F`, stride 0x220" reading therefore cannot be served by this build —
 * it is an attribution/version error, not a second wire contract. The
 * unqualified preset-header reading is consequently no longer gated; the FM3
 * cache walk keeps its own (mislabeled) 0x9F emission for byte compatibility —
 * see `cache/gen3WalkModel.ts` and `PACKAGE9-REPORT.md`.
 *
 * REPLY-LENGTH RECONCILIATION. The round-2 prose quotes "242 B" and derives it
 * as `23 + ceil(0x130*8/7) = 23 + 219`. That arithmetic is impossible: 219
 * septets carry at most 191 raw bytes, and `0x130` = 304 bytes needs 348
 * septets. The campaign's own physical-device-validated reply-length law
 * (`23 + ceil(plen*8/7)`, observed at 23/33/60/243/316/590 B) makes this reply
 * **371 B** (`21 + 348 + 2`), which is also the canonical spec's
 * `response_grammar.total_bytes` for this op. 371 is what is implemented; the
 * quoted 242 is exposed only as `GEN3_PRESET_HEADER_U2_QUOTED_REPLY_BYTES` so
 * the discrepancy stays visible instead of silently propagating.
 *
 * EVIDENCE CLASS: FM3 static firmware only. No `0x9F` reply was ever captured
 * (M-07), so this is NOT physical-device-validated, and FM9/III are NOT claimed
 * (`cross_device = Blocked/Unresolved`). Unknown fields stay unknown: the
 * `decodedWord0` meaning and every field name inside the `0x100` decoded tail.
 *
 * Pure code, browser-safe, transport-independent: builds and parses bytes only.
 */
import { FUNC1_REPLY_HEADER_BYTES, buildFunc1Request, encodeSubOp14, func1StatusName, parseFunc1Reply } from './container.js';
import { decodeGen3NameField } from './nameField.js';
import { septetStreamLength } from '../../shared/septetStream.js';
import { assertGen3Model, MODEL_FM3 } from './telemetry.js';

/** func-1 sub-op: preset header read (wire `1F 01`). */
export const SUB_PRESET_HEADER_READ = 0x9f;

/**
 * Preset slots the handler services (`slot < 0x200`; outside -> error 5).
 *
 * This is the shared gen-3 `0x9F` CONTRACT bound, NOT a per-model preset-slot
 * count: the III has 1,024 storage slots and the FM3/FM9 512 (see
 * `localReads.presetSlotProfileForModel`), and the VP4's preset-slot count is
 * UNESTABLISHED in the registry (`limits.presetSlots` is null — do not invent
 * one). VP4 does not reach this builder anyway: its fn-1 plane has no sub-op, so
 * `assertGen3ParameterPlane` refuses model 0x14 first.
 */
export const GEN3_PRESET_HEADER_SLOT_COUNT = 0x200;

/** Declared payload bytes of every `0x9F` reply (`0x130`). */
export const GEN3_PRESET_HEADER_PAYLOAD_BYTES = 0x130;
/**
 * Total reply bytes under the validated func-1 length law
 * (`FUNC1_REPLY_HEADER_BYTES + ceil(0x130*8/7) + 2` = 371).
 */
export const GEN3_PRESET_HEADER_REPLY_BYTES =
  FUNC1_REPLY_HEADER_BYTES + septetStreamLength(GEN3_PRESET_HEADER_PAYLOAD_BYTES) + 2;
/**
 * The round-2 prose's quoted total (242). Arithmetically inconsistent with the
 * `0x130` payload (see the module comment); NOT a wire geometry. Kept as a named
 * constant so tests can pin the reconciliation.
 */
export const GEN3_PRESET_HEADER_U2_QUOTED_REPLY_BYTES = 242;

/** `slot` (u32 LE) — the request slot echoed by the handler. */
export const GEN3_PRESET_HEADER_SLOT_OFFSET = 0x00;
/** Reserved u32 at `+0x04`; the handler writes a literal zero. */
export const GEN3_PRESET_HEADER_RESERVED0_OFFSET = 0x04;
/** First decoded word at `+0x08`; checksum / version / length — UNKNOWN. */
export const GEN3_PRESET_HEADER_DECODED_WORD_OFFSET = 0x08;
/** Reserved u32 at `+0x0C`; the handler writes a literal zero. */
export const GEN3_PRESET_HEADER_RESERVED1_OFFSET = 0x0c;
/** 32-byte preset name at `+0x10`. */
export const GEN3_PRESET_HEADER_NAME_OFFSET = 0x10;
/** Width of the name field. */
export const GEN3_PRESET_HEADER_NAME_BYTES = 0x20;
/** Start of the decoded tail at `+0x30`. */
export const GEN3_PRESET_HEADER_DECODED_OFFSET = 0x30;
/** Decoded-tail width: the first 0x100 bytes of the decompressed preset. */
export const GEN3_PRESET_HEADER_DECODED_BYTES = 0x100;

/** Handler result codes carried in the reply validity word. */
export const GEN3_PRESET_HEADER_ERRORS = Object.freeze({
  /** `slot` outside 0..0x1FF. */
  SLOT_RANGE: 5,
  /** Slot magic mismatch: `u16 at slot*0x4000+base+2 != 0xAA55` (empty / not a preset). */
  SLOT_MAGIC: 6,
});

/** Human meaning of a `0x9F` handler result code, or `undefined`. */
export function gen3PresetHeaderErrorName(code: number): string | undefined {
  if (code === GEN3_PRESET_HEADER_ERRORS.SLOT_RANGE) {
    return 'slot outside 0..0x1FF';
  }
  if (code === GEN3_PRESET_HEADER_ERRORS.SLOT_MAGIC) {
    return 'slot magic mismatch (empty slot / not a preset)';
  }
  return undefined;
}

/** One preset-header read, as catalogued. Sizes are the contract's own numbers. */
export interface Gen3PresetHeaderContract {
  readonly subOp: number;
  readonly id: string;
  readonly title: string;
  /** Request bytes (always 23 for a func-1 read with no payload). */
  readonly requestBytes: number;
  /** Total reply bytes under the validated length law. */
  readonly replyBytes: number;
  /** Declared payload bytes (`0x130`). */
  readonly payloadBytes: number;
  /** Models this layout is evidence-backed on. FM3 only; no cross-device claim. */
  readonly validatedModels: readonly number[];
  readonly evidence: 'fm3-static-firmware';
  /** What remains explicitly unknown (never omitted). */
  readonly unresolved: readonly string[];
}

/** The single `0x9F` preset-header contract. */
export const GEN3_PRESET_HEADER_CONTRACT: Gen3PresetHeaderContract = Object.freeze({
  subOp: SUB_PRESET_HEADER_READ,
  id: 'func:0x01/sub:0x9F',
  title: 'Preset header read (slot -> 0x130-byte header incl. name + first 0x100 decoded bytes)',
  requestBytes: 23,
  replyBytes: GEN3_PRESET_HEADER_REPLY_BYTES,
  payloadBytes: GEN3_PRESET_HEADER_PAYLOAD_BYTES,
  validatedModels: Object.freeze([MODEL_FM3]),
  evidence: 'fm3-static-firmware',
  unresolved: Object.freeze([
    'the +0x08 word: a checksum, a version word or a length (U2 could not distinguish them)',
    'every field name inside the +0x30..+0x130 decoded tail (run-time Huffman output)',
  ]),
});

/** A decoded `0x9F` reply. The decoded tail is exposed raw, never interpreted. */
export interface Gen3PresetHeader {
  readonly model: number;
  /** The slot echoed at `+0x00` (0..0x1FF). */
  readonly slot: number;
  /** Reserved u32 at `+0x04`; contractually 0. */
  readonly reserved0: number;
  /** The `+0x08` word; meaning UNKNOWN (checksum / version / length). */
  readonly decodedWord0: number;
  /** Reserved u32 at `+0x0C`; contractually 0. */
  readonly reserved1: number;
  /** NUL/space-trimmed 32-byte preset name at `+0x10`. */
  readonly name: string;
  /** The raw 0x100-byte decompressed tail at `+0x30`; field names UNKNOWN. */
  readonly decodedBytes: Uint8Array;
  /** The reply's 5-septet value word (echo/0). */
  readonly valueU32: number;
  /** The reply validity word: 0 on success, 5/6 for the handler errors. */
  readonly status: number;
}

function hex(n: number): string {
  return `0x${(n & 0xff).toString(16).padStart(2, '0')}`;
}

function assertSlot(slot: number, what: string): void {
  if (!Number.isInteger(slot) || slot < 0 || slot >= GEN3_PRESET_HEADER_SLOT_COUNT) {
    throw new Error(
      `${what}: slot ${slot} is outside the serviced range 0..0x${(GEN3_PRESET_HEADER_SLOT_COUNT - 1).toString(16)}`,
    );
  }
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

/**
 * Build the preset-header read (`0x9F`). The slot rides the 5-septet value
 * field; the sub-op is encoded as `1F 01` by the shared container. A slot
 * outside 0..0x1FF is refused here rather than sent and answered with error 5.
 */
export function buildPresetHeaderRead(slot: number, model: number): number[] {
  assertGen3Model(model, 'buildPresetHeaderRead');
  assertSlot(slot, 'buildPresetHeaderRead');
  return buildFunc1Request({ model, subOp: SUB_PRESET_HEADER_READ, value: slot });
}

/**
 * Decode a `0x9F` reply.
 *
 * Correlate by request order (the handler echoes the slot at `+0x00`, but the
 * wire's eid/pid echo is not the slot). Pass `expectedSlot` to require the
 * payload echo to agree with the request.
 */
export function parsePresetHeader(
  frame: ArrayLike<number>,
  model?: number,
  expectedSlot?: number,
): Gen3PresetHeader {
  if (expectedSlot !== undefined) assertSlot(expectedSlot, 'parsePresetHeader');
  const reply = parseFunc1Reply(
    frame,
    {
      subOp: SUB_PRESET_HEADER_READ,
      payloadLength: GEN3_PRESET_HEADER_PAYLOAD_BYTES,
      ...(model !== undefined ? { model } : {}),
    },
    'parsePresetHeader',
  );

  if (reply.status !== 0) {
    const handler = gen3PresetHeaderErrorName(reply.status);
    if (handler !== undefined) {
      throw new Error(`parsePresetHeader: the device rejected the read (validity ${reply.status}: ${handler})`);
    }
    const name = func1StatusName(reply.status);
    throw new Error(
      `parsePresetHeader: the device declined the read (validity ${reply.status}${name ? ` ${name}` : ''})`,
    );
  }

  const payload = reply.payloadBytes;
  const slot = readU32LE(payload, GEN3_PRESET_HEADER_SLOT_OFFSET);
  if (slot >= GEN3_PRESET_HEADER_SLOT_COUNT) {
    throw new Error(
      `parsePresetHeader: echoed slot ${slot} is outside the serviced range ` +
        `0..0x${(GEN3_PRESET_HEADER_SLOT_COUNT - 1).toString(16)}`,
    );
  }
  if (expectedSlot !== undefined && slot !== expectedSlot) {
    throw new Error(`parsePresetHeader: echoed slot ${slot} != requested slot ${expectedSlot}`);
  }
  const reserved0 = readU32LE(payload, GEN3_PRESET_HEADER_RESERVED0_OFFSET);
  if (reserved0 !== 0) {
    throw new Error(`parsePresetHeader: reserved word at +0x04 is ${reserved0}, not the contract's 0`);
  }
  const reserved1 = readU32LE(payload, GEN3_PRESET_HEADER_RESERVED1_OFFSET);
  if (reserved1 !== 0) {
    throw new Error(`parsePresetHeader: reserved word at +0x0C is ${reserved1}, not the contract's 0`);
  }

  const decodedBytes = payload.slice(
    GEN3_PRESET_HEADER_DECODED_OFFSET,
    GEN3_PRESET_HEADER_DECODED_OFFSET + GEN3_PRESET_HEADER_DECODED_BYTES,
  );
  if (decodedBytes.length !== GEN3_PRESET_HEADER_DECODED_BYTES) {
    throw new Error(
      `parsePresetHeader: decoded tail is ${decodedBytes.length} bytes, expected ${GEN3_PRESET_HEADER_DECODED_BYTES}`,
    );
  }

  return {
    model: reply.model,
    slot,
    reserved0,
    decodedWord0: readU32LE(payload, GEN3_PRESET_HEADER_DECODED_WORD_OFFSET),
    reserved1,
    name: decodeGen3NameField(payload, GEN3_PRESET_HEADER_NAME_OFFSET, GEN3_PRESET_HEADER_NAME_BYTES),
    decodedBytes,
    valueU32: reply.valueU32,
    status: reply.status,
  };
}

/** The prescribed func-1 sub-op wire septets for `0x9F` (`1F 01`). */
export const GEN3_PRESET_HEADER_WIRE_SEPTETS: readonly [number, number] = Object.freeze(
  encodeSubOp14(SUB_PRESET_HEADER_READ),
);

/** Debug helper: the `0x9F` handler error name for a reply validity word. */
export function describePresetHeaderStatus(status: number): string {
  return gen3PresetHeaderErrorName(status) ?? func1StatusName(status) ?? `unknown status ${hex(status)}`;
}
