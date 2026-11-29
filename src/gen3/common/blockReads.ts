/**
 * Gen-3 block reads: the `sub 0x01` block descriptor, the `sub 0x39` f32 block
 * scalar, and the ARM-local typed-block accessor family
 * (`0x02`/`0x03`/`0x04`/`0x06`/`0x07`/`0x13`/`0x17`/`0x18`/`0x80`/`0x83`).
 *
 * Contracts: Worker U2, round 2 (`firmware-analysis/round2/01-…`, `02-…`,
 * `03-TYPED-BLOCK-ACCESSORS.md`), which decode the ARM pre-gate
 * `FUN_c441C590` and the per-block roster record at `0xC1857AC0` (stride
 * `0x44`). These are the LOCAL half of each accessor; the fallback path (when
 * the requested block is not occupied) is the DSP mailbox and is NOT modelled.
 *
 * THE ROUTING RULE (U2, instruction-exact):
 *
 *   if 0x400 <= eid <= 0x440 : eid -= 0x300
 *   if !(0 < eid < 0x140)    -> status 2 (block unresolved), forwarded
 *   if roster[eid].+0x40 == 0 -> status 2 (block unresolved), forwarded
 *   else the accessor runs the ARM-local read
 *
 * A byte codec cannot see the device's roster, so the range half is validated
 * here ({@link normalizeGen3BlockEid} / {@link gen3BlockReadRoute}) and the
 * occupancy half is a caller fact: pass what you know to
 * {@link gen3BlockReadRoute}. Builders accept only the serviced eid range.
 *
 * REPLY GEOMETRY (U2):
 *
 *   sub 0x01  block descriptor, forwarded  87 B, 56 B payload
 *             +0x00 u32 blockId       +0x04 u32 modelId
 *             +0x08 char[32] name     +0x28 char[8] shortName
 *             +0x30 u8 classOrdinal   +0x31 u8[7] attribute bytes
 *             (the 5-septet value word is opaque)
 *   sub 0x39  f32 block scalar           23 B, value = f32, request `b` ignored
 *   sub 0x02  selector u16               23 B, value = u16 (upper half zero)
 *   sub 0x03  selected cell block type   23 B, value = u8 roster+0x39
 *   sub 0x04  request-eid block type     23 B, value = u8 roster+0x39
 *   sub 0x06  block name                 23 + ceil((strlen+1)*8/7) B,
 *                                        payload = NUL-terminated name
 *   sub 0x07  flag                       23 B, value = u8 roster+0x38
 *   sub 0x13  bypass                     23 B, value = u8 roster+0x3D
 *   sub 0x17  channel                    23 B, value = u8 roster+0x3B
 *   sub 0x18  flag                       23 B, value = u8 roster+0x3A
 *   sub 0x80  flag (new local sub)       23 B, value = u8 roster+0x3E
 *   sub 0x83  class word                 23 B, value = u32 roster+0x24
 *
 * UNKNOWN IS KEPT UNKNOWN: the `classOrdinal`/`modelId` NAME mappings, the
 * seven descriptor attribute bytes, the meaning of the three flag bytes, the
 * bypass/channel value domains and the `0x39` quantity name are all recorded as
 * hypotheses by U2 and are NOT invented here — the numeric values pass through.
 * `0x05` has no local path at all (always forwarded) and has no builder here.
 *
 * EVIDENCE: FM3 firmware `fw13.complete.bin`, ARM decode. NOT
 * physical-device-validated: no hardware receipt exists for this family. For
 * `0x01` and `0x39` the layout is additionally corroborated by the preserved
 * real FM3 capture replayed offline (41,299 descriptor replies / 3,174 non-zero
 * scalar replies); neither fact is a live receipt from this library. FM9 and
 * Axe-Fx III are NOT claimed: no image or capture for either covers these ops.
 *
 * Pure code, browser-safe, transport-independent: builds and parses bytes only.
 */
import { buildFunc1Request, func1StatusName, parseFunc1Reply } from './container.js';
import type { Func1Reply } from './container.js';
import { decodeGen3NameField } from './nameField.js';
import { assertGen3Model } from './telemetry.js';

// ── routing / eid discipline ──────────────────────────────────────────────

/** Smallest serviced block eid (`0 < eid`). */
export const GEN3_BLOCK_EID_MIN = 1;
/** Largest serviced block eid (`eid < 0x140`). */
export const GEN3_BLOCK_EID_MAX = 0x13f;
/** Alias window the pre-gate folds back by `-0x300` before the range test. */
export const GEN3_BLOCK_EID_ALIAS_MIN = 0x400;
export const GEN3_BLOCK_EID_ALIAS_MAX = 0x440;

/**
 * Fold the pre-gate's alias window: `0x400..0x440 -> 0x100..0x140`. Any other
 * value is returned unchanged. Non-integers are refused.
 */
export function normalizeGen3BlockEid(eid: number, what = 'normalizeGen3BlockEid'): number {
  if (!Number.isInteger(eid)) throw new Error(`${what}: effect id ${eid} is not an integer`);
  if (eid >= GEN3_BLOCK_EID_ALIAS_MIN && eid <= GEN3_BLOCK_EID_ALIAS_MAX) return eid - 0x300;
  return eid;
}

function assertGen3BlockEid(eid: number, what: string): void {
  const normalized = normalizeGen3BlockEid(eid, what);
  if (normalized < GEN3_BLOCK_EID_MIN || normalized > GEN3_BLOCK_EID_MAX) {
    throw new Error(
      `${what}: effect id ${eid} (normalized ${normalized}) is outside the serviced range ` +
        `${GEN3_BLOCK_EID_MIN}..0x${GEN3_BLOCK_EID_MAX.toString(16)}`,
    );
  }
}

/** Where one accessor read resolves, per U2's pre-gate. */
export interface Gen3BlockReadRoute {
  /** `local` = the ARM read in this module; `forwarded` = DSP mailbox (not modelled). */
  readonly routing: 'local' | 'forwarded';
  /** The eid after the alias fold. */
  readonly eid: number;
  /** Why the routing decision was made (explicit, not inferred). */
  readonly reason: string;
}

/**
 * Apply U2's routing rule to a request eid plus the caller's knowledge of the
 * roster occupancy (`roster[eid].+0x40 != 0`). The range half is decided here;
 * the occupancy half is supplied. A non-integer eid is refused; every other
 * eid resolves to `forwarded` rather than throwing, because that is exactly what
 * the device does (status 2 + the unknown forwarded reply shape).
 */
export function gen3BlockReadRoute(eid: number, rosterOccupied: boolean): Gen3BlockReadRoute {
  const normalized = normalizeGen3BlockEid(eid, 'gen3BlockReadRoute');
  if (normalized < GEN3_BLOCK_EID_MIN || normalized > GEN3_BLOCK_EID_MAX) {
    return { routing: 'forwarded', eid: normalized, reason: 'eid outside 0 < eid < 0x140' };
  }
  if (!rosterOccupied) {
    return { routing: 'forwarded', eid: normalized, reason: 'roster[eid].+0x40 == 0 (block not occupied)' };
  }
  return { routing: 'local', eid: normalized, reason: 'serviced eid + occupied roster slot' };
}

// ── sub-op constants ──────────────────────────────────────────────────────

/** fn 0x01 sub-op: block descriptor (forwarded, 87-byte reply). */
export const SUB_BLOCK_DESCRIPTOR_READ = 0x01;
/** fn 0x01 sub-op: selector-indexed u16 read (always local; request eid ignored). */
export const SUB_SELECTOR_U16_READ = 0x02;
/** fn 0x01 sub-op: block type of the UI-SELECTED cell (request eid only gates routing). */
export const SUB_SELECTED_BLOCK_TYPE_READ = 0x03;
/** fn 0x01 sub-op: block type of the requested eid. */
export const SUB_BLOCK_TYPE_READ = 0x04;
/** fn 0x01 sub-op: block name (variable-length reply). */
export const SUB_BLOCK_NAME_READ = 0x06;
/** fn 0x01 sub-op: flag byte at roster `+0x38`. */
export const SUB_BLOCK_FLAG_38_READ = 0x07;
/** fn 0x01 sub-op: bypass byte at roster `+0x3D`. */
export const SUB_BLOCK_BYPASS_READ = 0x13;
/** fn 0x01 sub-op: channel byte at roster `+0x3B`. */
export const SUB_BLOCK_CHANNEL_READ = 0x17;
/** fn 0x01 sub-op: flag byte at roster `+0x3A`. */
export const SUB_BLOCK_FLAG_3A_READ = 0x18;
/** fn 0x01 sub-op: f32 block scalar (forwarded; request `b` ignored). */
export const SUB_BLOCK_SCALAR_READ = 0x39;
/** fn 0x01 sub-op: flag byte at roster `+0x3E` (U2's new local case). */
export const SUB_BLOCK_FLAG_3E_READ = 0x80;
/** fn 0x01 sub-op: block-class word at roster `+0x24`. */
export const SUB_BLOCK_CLASS_WORD_READ = 0x83;

// ── descriptor geometry ───────────────────────────────────────────────────

/** Declared payload bytes of a `0x01` reply. */
export const GEN3_BLOCK_DESCRIPTOR_PAYLOAD_BYTES = 56;
/** Total bytes of a `0x01` reply: `23 + ceil(56*8/7)`. */
export const GEN3_BLOCK_DESCRIPTOR_REPLY_BYTES = 87;
/** `blockId` (u32 LE) — the `a` echoed by the device. */
export const GEN3_BLOCK_DESCRIPTOR_BLOCK_ID_OFFSET = 0x00;
/** `modelId` (u32 LE) — observed per block; the NAME mapping is a hypothesis. */
export const GEN3_BLOCK_DESCRIPTOR_MODEL_ID_OFFSET = 0x04;
/** Long name, 32 bytes. */
export const GEN3_BLOCK_DESCRIPTOR_NAME_OFFSET = 0x08;
/** Long-name field width. */
export const GEN3_BLOCK_DESCRIPTOR_NAME_BYTES = 0x20;
/** Short name, 8 bytes. */
export const GEN3_BLOCK_DESCRIPTOR_SHORT_NAME_OFFSET = 0x28;
/** Short-name field width. */
export const GEN3_BLOCK_DESCRIPTOR_SHORT_NAME_BYTES = 0x08;
/** Block-class ordinal (u8); the ordinal -> class NAME mapping is a hypothesis. */
export const GEN3_BLOCK_DESCRIPTOR_CLASS_ORDINAL_OFFSET = 0x30;
/** Seven attribute bytes at `+0x31..+0x37`; meaning unknown. */
export const GEN3_BLOCK_DESCRIPTOR_ATTRS_OFFSET = 0x31;
/** Number of attribute bytes. */
export const GEN3_BLOCK_DESCRIPTOR_ATTR_COUNT = 7;

// ── contract table ────────────────────────────────────────────────────────

/**
 * Evidence classes used here. Both are FM3-only and neither is a live receipt.
 * `fm3-static-firmware` = ARM decode only; `fm3-capture-offline` = the same
 * decode plus a preserved real-device capture replayed offline.
 */
export type Gen3BlockReadEvidence = 'fm3-static-firmware' | 'fm3-capture-offline';

/** How a read resolves, per U2. */
export type Gen3BlockReadRouting = 'local-request-dependent' | 'local-always' | 'forwarded-dsp-mailbox';

/** The typed value an accessor returns. */
export type Gen3BlockReadValueKind = 'block-descriptor' | 'u16' | 'u8' | 'u32' | 'f32' | 'name';

/** One block read, as catalogued. Sizes are the contract's own numbers. */
export interface Gen3BlockReadContract {
  readonly subOp: number;
  readonly id: string;
  readonly title: string;
  /** Fixed total reply bytes, or `null` when the length is data-dependent. */
  readonly replyBytes: number | null;
  /** Fixed payload bytes, or `null` when the length is data-dependent. */
  readonly payloadBytes: number | null;
  /** The targeted roster byte, or `null` when the read is not a roster byte read. */
  readonly rosterOffset: number | null;
  readonly valueKind: Gen3BlockReadValueKind;
  readonly routing: Gen3BlockReadRouting;
  readonly evidence: Gen3BlockReadEvidence;
  /** What remains unknown about this op, stated explicitly (never omitted). */
  readonly unresolved: readonly string[];
}

/** The eleven block reads this module implements. */
export const GEN3_BLOCK_READ_CONTRACTS: readonly Gen3BlockReadContract[] = Object.freeze([
  Object.freeze({
    subOp: SUB_BLOCK_DESCRIPTOR_READ,
    id: 'func:0x01/sub:0x01',
    title: 'Block descriptor (blockId, modelId, names, class ordinal, attributes)',
    replyBytes: GEN3_BLOCK_DESCRIPTOR_REPLY_BYTES,
    payloadBytes: GEN3_BLOCK_DESCRIPTOR_PAYLOAD_BYTES,
    rosterOffset: null,
    valueKind: 'block-descriptor',
    routing: 'forwarded-dsp-mailbox',
    evidence: 'fm3-capture-offline',
    unresolved: Object.freeze([
      'modelId -> model/algorithm NAME mapping (0x25 is shared by Compressor and Filter)',
      'classOrdinal -> block-class NAME mapping',
      'the seven attribute bytes at +0x31..+0x37',
      'the 5-septet value word (opaque, NaN-like sentinel in most captured blocks)',
    ]),
  }),
  Object.freeze({
    subOp: SUB_SELECTOR_U16_READ,
    id: 'func:0x01/sub:0x02',
    title: 'Selector-indexed u16 read',
    replyBytes: 23,
    payloadBytes: 0,
    rosterOffset: null,
    valueKind: 'u16',
    routing: 'local-always',
    evidence: 'fm3-static-firmware',
    unresolved: Object.freeze([
      'the address depends on the UI selector write (sub 0x30), so a concurrent selection changes the answer',
    ]),
  }),
  Object.freeze({
    subOp: SUB_SELECTED_BLOCK_TYPE_READ,
    id: 'func:0x01/sub:0x03',
    title: 'Block type of the UI-selected cell',
    replyBytes: 23,
    payloadBytes: 0,
    rosterOffset: 0x39,
    valueKind: 'u8',
    routing: 'local-request-dependent',
    evidence: 'fm3-static-firmware',
    unresolved: Object.freeze(['the request eid gates routing only; the value is the SELECTED cell block type']),
  }),
  Object.freeze({
    subOp: SUB_BLOCK_TYPE_READ,
    id: 'func:0x01/sub:0x04',
    title: 'Block type of the requested eid',
    replyBytes: 23,
    payloadBytes: 0,
    rosterOffset: 0x39,
    valueKind: 'u8',
    routing: 'local-request-dependent',
    evidence: 'fm3-static-firmware',
    unresolved: Object.freeze(['the block-type ordinal -> type NAME mapping']),
  }),
  Object.freeze({
    subOp: SUB_BLOCK_NAME_READ,
    id: 'func:0x01/sub:0x06',
    title: 'Block name',
    replyBytes: null,
    payloadBytes: null,
    rosterOffset: 0x18,
    valueKind: 'name',
    routing: 'local-request-dependent',
    evidence: 'fm3-static-firmware',
    unresolved: Object.freeze(['the maximum roster-name length (the reply carries strlen+1 bytes)']),
  }),
  Object.freeze({
    subOp: SUB_BLOCK_FLAG_38_READ,
    id: 'func:0x01/sub:0x07',
    title: 'Flag byte at roster +0x38',
    replyBytes: 23,
    payloadBytes: 0,
    rosterOffset: 0x38,
    valueKind: 'u8',
    routing: 'local-request-dependent',
    evidence: 'fm3-static-firmware',
    unresolved: Object.freeze(['the flag byte meaning']),
  }),
  Object.freeze({
    subOp: SUB_BLOCK_BYPASS_READ,
    id: 'func:0x01/sub:0x13',
    title: 'Bypass byte at roster +0x3D',
    replyBytes: 23,
    payloadBytes: 0,
    rosterOffset: 0x3d,
    valueKind: 'u8',
    routing: 'local-request-dependent',
    evidence: 'fm3-static-firmware',
    unresolved: Object.freeze(['the value domain (the byte is passed through, never coerced to a boolean)']),
  }),
  Object.freeze({
    subOp: SUB_BLOCK_CHANNEL_READ,
    id: 'func:0x01/sub:0x17',
    title: 'Channel byte at roster +0x3B',
    replyBytes: 23,
    payloadBytes: 0,
    rosterOffset: 0x3b,
    valueKind: 'u8',
    routing: 'local-request-dependent',
    evidence: 'fm3-static-firmware',
    unresolved: Object.freeze([
      'the value domain (the byte is passed through)',
      'the editor channel command is func 0x0B, not this sub-op',
    ]),
  }),
  Object.freeze({
    subOp: SUB_BLOCK_FLAG_3A_READ,
    id: 'func:0x01/sub:0x18',
    title: 'Flag byte at roster +0x3A',
    replyBytes: 23,
    payloadBytes: 0,
    rosterOffset: 0x3a,
    valueKind: 'u8',
    routing: 'local-request-dependent',
    evidence: 'fm3-static-firmware',
    unresolved: Object.freeze(['the flag byte meaning']),
  }),
  Object.freeze({
    subOp: SUB_BLOCK_SCALAR_READ,
    id: 'func:0x01/sub:0x39',
    title: 'f32 block scalar (request `b` ignored)',
    replyBytes: 23,
    payloadBytes: 0,
    rosterOffset: null,
    valueKind: 'f32',
    routing: 'forwarded-dsp-mailbox',
    evidence: 'fm3-capture-offline',
    unresolved: Object.freeze(['the quantity name (level / mix / activity); captured values are level-like in [0,1]']),
  }),
  Object.freeze({
    subOp: SUB_BLOCK_FLAG_3E_READ,
    id: 'func:0x01/sub:0x80',
    title: 'Flag byte at roster +0x3E (new local sub)',
    replyBytes: 23,
    payloadBytes: 0,
    rosterOffset: 0x3e,
    valueKind: 'u8',
    routing: 'local-request-dependent',
    evidence: 'fm3-static-firmware',
    unresolved: Object.freeze(['the flag byte meaning', 'this sub-op is absent from the pre-round-2 registry']),
  }),
  Object.freeze({
    subOp: SUB_BLOCK_CLASS_WORD_READ,
    id: 'func:0x01/sub:0x83',
    title: 'Block-class word at roster +0x24',
    replyBytes: 23,
    payloadBytes: 0,
    rosterOffset: 0x24,
    valueKind: 'u32',
    routing: 'local-request-dependent',
    evidence: 'fm3-static-firmware',
    unresolved: Object.freeze(['the word -> class NAME mapping']),
  }),
]);

/** The catalogued block read for a logical sub-op, if it is one of the eleven. */
export function gen3BlockReadContract(subOp: number): Gen3BlockReadContract | undefined {
  return GEN3_BLOCK_READ_CONTRACTS.find((contract) => contract.subOp === subOp);
}

// ── builders ──────────────────────────────────────────────────────────────

function buildBlockRequest(subOp: number, effectId: number, paramId: number, model: number, what: string): number[] {
  assertGen3Model(model, what);
  assertGen3BlockEid(effectId, what);
  return buildFunc1Request({ model, subOp, effectId, paramId });
}

/**
 * The two FORWARDED reads (`0x01`, `0x39`) do not pass the ARM pre-gate, so the
 * local routing rule's eid range is not imposed on them: only the wire's 14-bit
 * fields are validated. (`0x39` is per-block by evidence, but its selector is
 * whatever the caller sends; the device decides.)
 */
function buildForwardedBlockRequest(
  subOp: number,
  effectId: number,
  paramId: number,
  model: number,
  what: string,
): number[] {
  assertGen3Model(model, what);
  for (const [field, value] of [['effectId', effectId], ['paramId', paramId]] as const) {
    if (!Number.isInteger(value) || value < 0 || value > 0x3fff) {
      throw new Error(`${what}: ${field} ${value} is outside the 14-bit field`);
    }
  }
  return buildFunc1Request({ model, subOp, effectId, paramId });
}

/** Build the `0x01` block-descriptor read (23 B; `paramId` is sent verbatim). */
export function buildBlockDescriptorRead(effectId: number, model: number, paramId = 0): number[] {
  return buildForwardedBlockRequest(
    SUB_BLOCK_DESCRIPTOR_READ,
    effectId,
    paramId,
    model,
    'buildBlockDescriptorRead',
  );
}

/** Build the `0x02` selector u16 read (23 B; request eid/pid are ignored, sent as 0). */
export function buildSelectorU16Read(model: number): number[] {
  assertGen3Model(model, 'buildSelectorU16Read');
  return buildFunc1Request({ model, subOp: SUB_SELECTOR_U16_READ });
}

/** Build the `0x03` selected-cell block-type read (23 B). */
export function buildSelectedBlockTypeRead(effectId: number, model: number): number[] {
  return buildBlockRequest(SUB_SELECTED_BLOCK_TYPE_READ, effectId, 0, model, 'buildSelectedBlockTypeRead');
}

/** Build the `0x04` request-eid block-type read (23 B). */
export function buildBlockTypeRead(effectId: number, model: number): number[] {
  return buildBlockRequest(SUB_BLOCK_TYPE_READ, effectId, 0, model, 'buildBlockTypeRead');
}

/** Build the `0x06` block-name read (23 B request). */
export function buildBlockNameRead(effectId: number, model: number): number[] {
  return buildBlockRequest(SUB_BLOCK_NAME_READ, effectId, 0, model, 'buildBlockNameRead');
}

/** Build the `0x07` flag read (roster `+0x38`; 23 B request). */
export function buildBlockFlag38Read(effectId: number, model: number): number[] {
  return buildBlockRequest(SUB_BLOCK_FLAG_38_READ, effectId, 0, model, 'buildBlockFlag38Read');
}

/** Build the `0x13` bypass read (roster `+0x3D`; 23 B request). */
export function buildBlockBypassRead(effectId: number, model: number): number[] {
  return buildBlockRequest(SUB_BLOCK_BYPASS_READ, effectId, 0, model, 'buildBlockBypassRead');
}

/** Build the `0x17` channel read (roster `+0x3B`; 23 B request). */
export function buildBlockChannelRead(effectId: number, model: number): number[] {
  return buildBlockRequest(SUB_BLOCK_CHANNEL_READ, effectId, 0, model, 'buildBlockChannelRead');
}

/** Build the `0x18` flag read (roster `+0x3A`; 23 B request). */
export function buildBlockFlag3ARead(effectId: number, model: number): number[] {
  return buildBlockRequest(SUB_BLOCK_FLAG_3A_READ, effectId, 0, model, 'buildBlockFlag3ARead');
}

/** Build the `0x39` f32 block-scalar read (23 B; `paramId` is the ignored `b` field). */
export function buildBlockScalarRead(effectId: number, model: number, paramId = 0): number[] {
  return buildForwardedBlockRequest(SUB_BLOCK_SCALAR_READ, effectId, paramId, model, 'buildBlockScalarRead');
}

/** Build the `0x80` flag read (roster `+0x3E`; 23 B request). */
export function buildBlockFlag3ERead(effectId: number, model: number): number[] {
  return buildBlockRequest(SUB_BLOCK_FLAG_3E_READ, effectId, 0, model, 'buildBlockFlag3ERead');
}

/** Build the `0x83` block-class-word read (23 B request). */
export function buildBlockClassWordRead(effectId: number, model: number): number[] {
  return buildBlockRequest(SUB_BLOCK_CLASS_WORD_READ, effectId, 0, model, 'buildBlockClassWordRead');
}

// ── reply decoding ────────────────────────────────────────────────────────

function rejectDeclined(reply: Func1Reply, what: string): void {
  if (reply.status === 0) return;
  const name = func1StatusName(reply.status);
  throw new Error(`${what}: the device declined the read (validity ${reply.status}${name ? ` ${name}` : ''})`);
}

function parseMinimalReply(
  frame: ArrayLike<number>,
  subOp: number,
  model: number | undefined,
  what: string,
): Func1Reply {
  const reply = parseFunc1Reply(
    frame,
    { subOp, payloadLength: 0, ...(model !== undefined ? { model } : {}) },
    what,
  );
  rejectDeclined(reply, what);
  return reply;
}

function parseValueReply(
  frame: ArrayLike<number>,
  subOp: number,
  model: number | undefined,
  what: string,
): Func1Reply {
  return parseMinimalReply(frame, subOp, model, what);
}

/** A decoded `0x01` block descriptor. */
export interface Gen3BlockDescriptor {
  readonly model: number;
  /** The echoed `a` (block id / selector). */
  readonly blockId: number;
  /** The `+0x04` word; its model/algorithm NAME mapping is a hypothesis. */
  readonly modelId: number;
  /** NUL/space-trimmed 32-byte long name. */
  readonly name: string;
  /** NUL/space-trimmed 8-byte short name. */
  readonly shortName: string;
  /** The `+0x30` byte; its class NAME mapping is a hypothesis. */
  readonly classOrdinal: number;
  /** The seven raw attribute bytes at `+0x31..+0x37`; meaning unknown. */
  readonly attributes: readonly number[];
  /** The 5-septet value word, opaque (never interpreted). */
  readonly valueU32: number;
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
 * Decode a `0x01` reply: exactly 87 bytes / 56 payload bytes. Rejects the
 * phantom 115-byte "80-byte payload" shape the pre-round-2 corpus assumed.
 */
export function parseBlockDescriptor(frame: ArrayLike<number>, model?: number): Gen3BlockDescriptor {
  const reply = parseFunc1Reply(
    frame,
    {
      subOp: SUB_BLOCK_DESCRIPTOR_READ,
      payloadLength: GEN3_BLOCK_DESCRIPTOR_PAYLOAD_BYTES,
      ...(model !== undefined ? { model } : {}),
    },
    'parseBlockDescriptor',
  );
  rejectDeclined(reply, 'parseBlockDescriptor');
  const payload = reply.payloadBytes;
  const attributes: number[] = [];
  for (let i = 0; i < GEN3_BLOCK_DESCRIPTOR_ATTR_COUNT; i++) {
    attributes.push(payload[GEN3_BLOCK_DESCRIPTOR_ATTRS_OFFSET + i] ?? 0);
  }
  return {
    model: reply.model,
    blockId: readU32LE(payload, GEN3_BLOCK_DESCRIPTOR_BLOCK_ID_OFFSET),
    modelId: readU32LE(payload, GEN3_BLOCK_DESCRIPTOR_MODEL_ID_OFFSET),
    name: decodeGen3NameField(payload, GEN3_BLOCK_DESCRIPTOR_NAME_OFFSET, GEN3_BLOCK_DESCRIPTOR_NAME_BYTES),
    shortName: decodeGen3NameField(
      payload,
      GEN3_BLOCK_DESCRIPTOR_SHORT_NAME_OFFSET,
      GEN3_BLOCK_DESCRIPTOR_SHORT_NAME_BYTES,
    ),
    classOrdinal: payload[GEN3_BLOCK_DESCRIPTOR_CLASS_ORDINAL_OFFSET] ?? 0,
    attributes,
    valueU32: reply.valueU32,
  };
}

/** A decoded byte-valued local read. */
export interface Gen3BlockByteRead {
  readonly model: number;
  readonly effectId: number;
  /** The accessor's u8 (low byte of the value word). */
  readonly valueByte: number;
  /** The raw 5-septet value word, kept so nothing is silently truncated. */
  readonly valueU32: number;
}

/** A decoded 32-bit local read. */
export interface Gen3BlockWordRead {
  readonly model: number;
  readonly effectId: number;
  readonly valueU32: number;
}

/** A decoded `0x39` block scalar. */
export interface Gen3BlockScalarRead {
  readonly model: number;
  readonly effectId: number;
  /** The echoed `b` field (ignored by the device). */
  readonly paramId: number;
  /** The value word as an IEEE-754 float32. */
  readonly valueF32: number;
  /** The same value word as its raw 32 bits. */
  readonly valueU32: number;
}

function decodeBlockByte(reply: Func1Reply): Gen3BlockByteRead {
  return {
    model: reply.model,
    effectId: reply.effectId,
    valueByte: reply.valueU32 & 0xff,
    valueU32: reply.valueU32,
  };
}

/** Decode a `0x03` reply: the UI-SELECTED cell's block-type byte. */
export function parseSelectedBlockType(frame: ArrayLike<number>, model?: number): Gen3BlockByteRead {
  return decodeBlockByte(parseValueReply(frame, SUB_SELECTED_BLOCK_TYPE_READ, model, 'parseSelectedBlockType'));
}

/** Decode a `0x04` reply: the requested eid's block-type byte. */
export function parseBlockType(frame: ArrayLike<number>, model?: number): Gen3BlockByteRead {
  return decodeBlockByte(parseValueReply(frame, SUB_BLOCK_TYPE_READ, model, 'parseBlockType'));
}

/** Decode a `0x07` reply: the roster `+0x38` flag byte (meaning unknown). */
export function parseBlockFlag38(frame: ArrayLike<number>, model?: number): Gen3BlockByteRead {
  return decodeBlockByte(parseValueReply(frame, SUB_BLOCK_FLAG_38_READ, model, 'parseBlockFlag38'));
}

/** Decode a `0x13` reply: the roster `+0x3D` byte (passed through, never coerced). */
export function parseBlockBypass(frame: ArrayLike<number>, model?: number): Gen3BlockByteRead {
  return decodeBlockByte(parseValueReply(frame, SUB_BLOCK_BYPASS_READ, model, 'parseBlockBypass'));
}

/** Decode a `0x17` reply: the roster `+0x3B` channel byte (passed through). */
export function parseBlockChannel(frame: ArrayLike<number>, model?: number): Gen3BlockByteRead {
  return decodeBlockByte(parseValueReply(frame, SUB_BLOCK_CHANNEL_READ, model, 'parseBlockChannel'));
}

/** Decode a `0x18` reply: the roster `+0x3A` flag byte (meaning unknown). */
export function parseBlockFlag3A(frame: ArrayLike<number>, model?: number): Gen3BlockByteRead {
  return decodeBlockByte(parseValueReply(frame, SUB_BLOCK_FLAG_3A_READ, model, 'parseBlockFlag3A'));
}

/** Decode a `0x80` reply: the roster `+0x3E` flag byte (meaning unknown). */
export function parseBlockFlag3E(frame: ArrayLike<number>, model?: number): Gen3BlockByteRead {
  return decodeBlockByte(parseValueReply(frame, SUB_BLOCK_FLAG_3E_READ, model, 'parseBlockFlag3E'));
}

/** Decode a `0x83` reply: the roster `+0x24` block-class word. */
export function parseBlockClassWord(frame: ArrayLike<number>, model?: number): Gen3BlockWordRead {
  const reply = parseValueReply(frame, SUB_BLOCK_CLASS_WORD_READ, model, 'parseBlockClassWord');
  return { model: reply.model, effectId: reply.effectId, valueU32: reply.valueU32 };
}

/** A decoded `0x02` selector read. */
export interface Gen3SelectorU16Read {
  readonly model: number;
  /** The u16 the contract defines (upper value half zero). */
  readonly valueU16: number;
  /** The raw value word (equal to `valueU16` after validation). */
  readonly valueU32: number;
}

/**
 * Decode a `0x02` reply. The contract's value is a u16 with the upper half
 * zero; a larger word is rejected rather than truncated.
 */
export function parseSelectorU16(frame: ArrayLike<number>, model?: number): Gen3SelectorU16Read {
  const reply = parseValueReply(frame, SUB_SELECTOR_U16_READ, model, 'parseSelectorU16');
  if (reply.valueU32 > 0xffff) {
    throw new Error(`parseSelectorU16: value 0x${reply.valueU32.toString(16)} does not fit the u16 contract`);
  }
  return { model: reply.model, valueU16: reply.valueU32, valueU32: reply.valueU32 };
}

/** A decoded `0x39` reply. */
export function parseBlockScalar(frame: ArrayLike<number>, model?: number): Gen3BlockScalarRead {
  const reply = parseValueReply(frame, SUB_BLOCK_SCALAR_READ, model, 'parseBlockScalar');
  if (!Number.isFinite(reply.valueF32)) {
    throw new Error(`parseBlockScalar: value 0x${reply.valueU32.toString(16)} is not a finite f32 scalar`);
  }
  return {
    model: reply.model,
    effectId: reply.effectId,
    paramId: reply.paramId,
    valueF32: reply.valueF32,
    valueU32: reply.valueU32,
  };
}

/** A decoded `0x06` reply. */
export interface Gen3BlockNameRead {
  readonly model: number;
  readonly effectId: number;
  /** The NUL-terminated roster name, trimmed. */
  readonly name: string;
  /** The declared payload including the trailing NUL (`strlen+1` bytes). */
  readonly payloadBytes: Uint8Array;
}

/**
 * Decode a `0x06` reply. The handler copies the roster name with `strcpy` and
 * declares `strlen+1` payload bytes, so the payload must be at least one byte
 * and its ONLY NUL is the last byte (an interior NUL would mean the declared
 * length is not `strlen+1`).
 */
export function parseBlockName(frame: ArrayLike<number>, model?: number): Gen3BlockNameRead {
  const reply = parseFunc1Reply(
    frame,
    { subOp: SUB_BLOCK_NAME_READ, ...(model !== undefined ? { model } : {}) },
    'parseBlockName',
  );
  rejectDeclined(reply, 'parseBlockName');
  const payload = reply.payloadBytes;
  if (payload.length < 1) {
    throw new Error('parseBlockName: the reply declares a 0-byte name (strcpy always includes the NUL)');
  }
  if (payload[payload.length - 1] !== 0) {
    throw new Error('parseBlockName: the last payload byte is not the NUL terminator');
  }
  for (let i = 0; i < payload.length - 1; i++) {
    if (payload[i] === 0) {
      throw new Error(`parseBlockName: interior NUL at payload byte ${i}; the declared length is not strlen+1`);
    }
  }
  return {
    model: reply.model,
    effectId: reply.effectId,
    name: decodeGen3NameField(payload, 0, payload.length - 1),
    payloadBytes: payload,
  };
}
