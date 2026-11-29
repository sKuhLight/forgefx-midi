/**
 * Gen-3 func-1 WRITE codecs — the qualified typed SET / control verbs, built on
 * the canonical shared func-1 container (`./container.ts`).
 *
 * PACKAGE 10 (WRITE direction). Contracts are `gen3-protocol-spec.json` v2.0.0
 * operation entries; every op below is a host→device SET. THIS MODULE BUILDS
 * AND PARSES BYTES ONLY — it never opens a transport, never sends, and exposes
 * no device handle. `deviceExecution` is a METADATA gate for the consumer:
 *
 *     direction:         'write'
 *     deviceExecution:   'requires-operator-authorization'
 *
 * A write is only ever issued by a caller that has its own operator
 * authorization; this library's contribution ends at the frame.
 *
 * IMPLEMENTED (each with a request builder + a reply/ack parser):
 *
 *   func:0x01/sub:0x00        value SET through the shared typed-parameter block
 *                             (D-04 RESOLVED in favour of the catalogue: the
 *                             handler decode is instruction-exact and calls the
 *                             block callback with the request value as a float;
 *                             the walk's "formatted-value string" reading is the
 *                             divergence and is NOT the operation)
 *   func:0x01/sub:0x0A..0x0F  the six typed SET groups — same shared block,
 *                             same six-field layout, only the sub byte differs
 *   func:0x01/sub:0x12        SET_BYPASS at the sub-op level (eid + 0/1, pid 0)
 *   func:0x01/sub:0x52        continuous SET, normalized float32 in the value
 *                             field
 *   func:0x01/sub:0x70        shared UI scratch word write (u32, opaque value)
 *   func:0x01/sub:0x81        control-event ACTION (sub wire septets 01 01)
 *
 * FIELD LAYOUT (catalogue `func1.request`):
 *
 *   F0 00 01 74 <model> 01 | sub:2x7 | effectId:2x7 | paramId:2x7 |
 *   value:5x7 | f5:2x7 | len:2x7 | payload:ceil(len*8/7) septets | cs F7
 *
 * The value field is the catalogue's `u32/f32 passed AS A FLOAT to the block
 * callback`. Both readings share the same 5 LSB-first septets
 * (`shared/septet32`), so a caller selects `{kind:'u32'}` or `{kind:'f32'}`;
 * this module does not guess which one a parameter wants.
 *
 * GATED / NOT EXPOSED here (see `GEN3_UNQUALIFIED_WRITES`): `0x10` (the
 * catalogue contradicts itself — transaction-end marker vs looper control,
 * D-05), `0x33`/`0x37` (unverified field assignment), `0x39`/`0x56`/`0x7B` and
 * the forwarded-generic namespace (M-08 opaque values), `0x13`/`0x17`
 * (Hypothesis-only GET verbs), the FM3-absent `0x5A-0x5C` write group, the
 * gated `0x7A-0x7C` user-cab restore, and every restore/upload family that
 * needs the transfer state machine (PACKAGE 11).
 *
 * EVIDENCE DISCIPLINE: every op here is `catalogue-static`. The catalogue may
 * mark a facet `Physical-device-validated` (0x52: S88/S93 SET captures), but
 * this campaign holds NO write receipt, so no op is presented as
 * hardware-validated and no FM9 / III behaviour is claimed.
 *
 * Pure code, browser-safe, transport-independent: builds and parses bytes only.
 */
import { float32Bits } from '../../shared/septet32.js';
import { parseGen3Ack } from './ack.js';
import type { Gen3Ack } from './ack.js';
import { buildFunc1Request, func1StatusName, parseFunc1Reply } from './container.js';
import { assertGen3Model, MODEL_FM3 } from './telemetry.js';
import type { Gen3Evidence } from './telemetry.js';

/** Direction marker on every contract and builder in this module. */
export const GEN3_WRITE_DIRECTION = 'write' as const;
export type Gen3WriteDirection = typeof GEN3_WRITE_DIRECTION;

/**
 * The execution gate. A consumer MUST obtain operator authorization before it
 * hands a frame from these builders to a transport; the library itself never
 * sends (and has no transport to send with).
 */
export const GEN3_WRITE_DEVICE_EXECUTION = 'requires-operator-authorization' as const;
export type Gen3WriteDeviceExecution = typeof GEN3_WRITE_DEVICE_EXECUTION;

/** This campaign's evidence class for every write: the catalogue, no receipt. */
export type Gen3WriteEvidence = 'catalogue-static';

/** func-1 sub-op: typed-parameter group 0x00 (the D-04 value SET). */
export const SUB_TYPED_SET_00 = 0x00;
/** func-1 sub-op: typed-parameter group 0x0A. */
export const SUB_TYPED_SET_0A = 0x0a;
/** func-1 sub-op: typed-parameter group 0x0B. */
export const SUB_TYPED_SET_0B = 0x0b;
/** func-1 sub-op: typed-parameter group 0x0C. */
export const SUB_TYPED_SET_0C = 0x0c;
/** func-1 sub-op: typed-parameter group 0x0D. */
export const SUB_TYPED_SET_0D = 0x0d;
/** func-1 sub-op: typed-parameter group 0x0E. */
export const SUB_TYPED_SET_0E = 0x0e;
/** func-1 sub-op: typed-parameter group 0x0F. */
export const SUB_TYPED_SET_0F = 0x0f;
/** func-1 sub-op: SET_BYPASS at the sub-op level. */
export const SUB_SET_BYPASS = 0x12;
/** func-1 sub-op: continuous typed SET (normalized). */
export const SUB_TYPED_SET_CONTINUOUS = 0x52;
/** func-1 sub-op: shared UI scratch-word write. */
export const SUB_SHARED_SCRATCH_WRITE = 0x70;
/** func-1 sub-op: control-event ACTION (wire septets `01 01`). */
export const SUB_CONTROL_EVENT_ACTION = 0x81;

/** The seven typed SET groups (`0x00`, `0x0A`-`0x0F`). */
export const GEN3_TYPED_SET_VALUE_SUBOPS: readonly number[] = Object.freeze([
  SUB_TYPED_SET_00,
  SUB_TYPED_SET_0A,
  SUB_TYPED_SET_0B,
  SUB_TYPED_SET_0C,
  SUB_TYPED_SET_0D,
  SUB_TYPED_SET_0E,
  SUB_TYPED_SET_0F,
]);

/** Every write sub-op this module implements. */
export const GEN3_TYPED_WRITE_SUBOPS: readonly number[] = Object.freeze([
  ...GEN3_TYPED_SET_VALUE_SUBOPS,
  SUB_SET_BYPASS,
  SUB_TYPED_SET_CONTINUOUS,
  SUB_SHARED_SCRATCH_WRITE,
  SUB_CONTROL_EVENT_ACTION,
]);

/** The catalogue's effect-id contract for the shared typed block. */
export const GEN3_EFFECT_ID_GLOBAL = 0x00;
/** First ordinary effect id the shared block resolves. */
export const GEN3_EFFECT_ID_MIN = 0x01;
/** Last ordinary effect id the shared block resolves. */
export const GEN3_EFFECT_ID_MAX = 0x13f;
/** First aliased effect id (`-0x300` unmapped). */
export const GEN3_EFFECT_ID_ALIAS_MIN = 0x400;
/** Last aliased effect id. */
export const GEN3_EFFECT_ID_ALIAS_MAX = 0x440;
/** Ordinary param ids are bounded by the block's pid count. */
export const GEN3_PARAM_ID_MAX = 0x103;
/** First reserved system param id (`0x3FAC..0x3FC6`). */
export const GEN3_PARAM_ID_RESERVED_MIN = 0x3fac;
/** Last reserved system param id. */
export const GEN3_PARAM_ID_RESERVED_MAX = 0x3fc6;

/** How a typed SET expresses its value on the wire (`none` for a field-less verb). */
export type Gen3TypedSetValueKind =
  | 'u32-or-f32-5septet'
  | 'normalized-f32-5septet'
  | 'bypass-0-1'
  | 'u32-opaque'
  | 'none';

/** How a non-zero reply validity word must be read for this op. */
export type Gen3WriteStatusRule = 'zero-is-accepted' | 'nonzero-is-not-failure';

/** One typed write, as catalogued, with this campaign's evidence statement. */
export interface Gen3TypedWriteContract {
  readonly subOp: number;
  readonly id: string;
  readonly title: string;
  readonly direction: Gen3WriteDirection;
  readonly deviceExecution: Gen3WriteDeviceExecution;
  /** This campaign holds no write receipt for any op here. */
  readonly evidence: Gen3WriteEvidence;
  /** The catalogue's own hardware facet (a capture claim, not our receipt). */
  readonly catalogueEvidence: Gen3Evidence;
  /** Models the catalogue validates this write on; empty when none. */
  readonly catalogueValidatedModels: readonly number[];
  readonly crossDevice: Gen3Evidence;
  readonly valueEncoding: Gen3TypedSetValueKind;
  /** Always 23 B: the request has no payload. */
  readonly requestBytes: 23;
  /** Always 23 B: the reply has no payload. */
  readonly replyBytes: 23;
  readonly statusRule: Gen3WriteStatusRule;
  readonly sideEffects: readonly string[];
  readonly hazards: readonly string[];
  readonly notes: readonly string[];
}

const TYPED_BLOCK_SIDE_EFFECTS: readonly string[] = Object.freeze([
  'may invoke the block change callback with the request value as a float',
  'when block+0x14C is null the write degenerates to a plain value-table read',
]);

const TYPED_BLOCK_HAZARDS: readonly string[] = Object.freeze([
  'MUST never enter a read-only allowlist: write-capable through block+0x14C',
  'whether block+0x14C is installed is runtime-only and cannot be decided statically (M-15)',
  'the 45 s burst bookkeeping is shared; 0x09/0x10 are the burst begin/end markers',
]);

const GROUP_TITLES: ReadonlyArray<readonly [number, string]> = Object.freeze([
  [SUB_TYPED_SET_0A, 'typed-parameter group 0x0A'],
  [SUB_TYPED_SET_0B, 'typed-parameter group 0x0B'],
  [SUB_TYPED_SET_0C, 'typed-parameter group 0x0C'],
  [SUB_TYPED_SET_0D, 'typed-parameter group 0x0D'],
  [SUB_TYPED_SET_0E, 'typed-parameter group 0x0E'],
  [SUB_TYPED_SET_0F, 'typed-parameter group 0x0F'],
]);

const TYPED_GROUP_CONTRACTS: readonly Gen3TypedWriteContract[] = Object.freeze(
  GROUP_TITLES.map(([subOp, title]): Gen3TypedWriteContract =>
    Object.freeze({
      subOp,
      id: `func:0x01/sub:0x${subOp.toString(16).toUpperCase().padStart(2, '0')}`,
      title,
      direction: GEN3_WRITE_DIRECTION,
      deviceExecution: GEN3_WRITE_DEVICE_EXECUTION,
      evidence: 'catalogue-static' as const,
      catalogueEvidence: 'statically-identified' as const,
      catalogueValidatedModels: Object.freeze([]),
      crossDevice: 'blocked' as const,
      valueEncoding: 'u32-or-f32-5septet' as const,
      requestBytes: 23 as const,
      replyBytes: 23 as const,
      statusRule: 'zero-is-accepted' as const,
      sideEffects: TYPED_BLOCK_SIDE_EFFECTS,
      hazards: TYPED_BLOCK_HAZARDS,
      notes: Object.freeze([
        'one shared handler with 0x00 / 0x09-0x10 / 0x52; only the sub byte differs',
        '0x00/0x0A-0x0F are not separately exercised in the catalogue (hardware facet MED)',
      ]),
    }),
  ),
);

/** The eleven typed/control writes this module implements. */
export const GEN3_TYPED_WRITE_CONTRACTS: readonly Gen3TypedWriteContract[] = Object.freeze([
  Object.freeze({
    subOp: SUB_TYPED_SET_00,
    id: 'func:0x01/sub:0x00',
    title: 'typed-parameter group 0x00 (value SET through the shared block callback)',
    direction: GEN3_WRITE_DIRECTION,
    deviceExecution: GEN3_WRITE_DEVICE_EXECUTION,
    evidence: 'catalogue-static' as const,
    catalogueEvidence: 'statically-identified' as const,
    catalogueValidatedModels: Object.freeze([]),
    crossDevice: 'statically-identified' as const,
    valueEncoding: 'u32-or-f32-5septet' as const,
    requestBytes: 23 as const,
    replyBytes: 23 as const,
    statusRule: 'zero-is-accepted' as const,
    sideEffects: TYPED_BLOCK_SIDE_EFFECTS,
    hazards: TYPED_BLOCK_HAZARDS,
    notes: Object.freeze([
      'D-04 RESOLVED for this codec: the catalogue handler decode (U1 5.5) is instruction-exact — ' +
        'sub 0x00 is the same shared value read/SET as 0x09-0x10/0x52, and the request value is passed ' +
        'to block+0x14C as a float',
      'the cache walk\'s "formatted-value string" reading (src/cache/liveWalk.ts) remains the ' +
        'divergent interpretation and is NOT this operation; the read path is left unchanged here',
      'the reply value is the POST-callback table word, not the request value',
    ]),
  }),
  ...TYPED_GROUP_CONTRACTS,
  Object.freeze({
    subOp: SUB_SET_BYPASS,
    id: 'func:0x01/sub:0x12',
    title: 'SET_BYPASS at the sub-op level (forwarded write)',
    direction: GEN3_WRITE_DIRECTION,
    deviceExecution: GEN3_WRITE_DEVICE_EXECUTION,
    evidence: 'catalogue-static' as const,
    catalogueEvidence: 'statically-identified' as const,
    catalogueValidatedModels: Object.freeze([]),
    crossDevice: 'blocked' as const,
    valueEncoding: 'bypass-0-1' as const,
    requestBytes: 23 as const,
    replyBytes: 23 as const,
    statusRule: 'zero-is-accepted' as const,
    sideEffects: Object.freeze(["changes the block's bypass state in the live edit buffer"]),
    hazards: Object.freeze([
      'write — never in a read-only allowlist',
      "prefer the external func 0x0A SET, which is the editor's wire path and is hardware-exercised",
      'the 0/1 value semantics are inferred from the caller, not decoded in the DSP half (MED)',
    ]),
    notes: Object.freeze(['pid 0 observed in the editor path; `paramId` is optional in the catalogue']),
  }),
  Object.freeze({
    subOp: SUB_TYPED_SET_CONTINUOUS,
    id: 'func:0x01/sub:0x52',
    title: 'Typed parameter SET, continuous form (shared block)',
    direction: GEN3_WRITE_DIRECTION,
    deviceExecution: GEN3_WRITE_DEVICE_EXECUTION,
    evidence: 'catalogue-static' as const,
    // The catalogue's own facet: S88/S93 SET captures. This campaign holds no receipt.
    catalogueEvidence: 'physical-device-validated' as const,
    catalogueValidatedModels: Object.freeze([MODEL_FM3]),
    crossDevice: 'statically-identified' as const,
    valueEncoding: 'normalized-f32-5septet' as const,
    requestBytes: 23 as const,
    replyBytes: 23 as const,
    statusRule: 'zero-is-accepted' as const,
    sideEffects: Object.freeze(['changes the parameter in the live edit buffer through the shared block']),
    hazards: Object.freeze([
      'the continuous SET: never in a read-only allowlist',
      'the 45 s burst reference is advanced by 0x52 (only 0x00/0x09/0x10 are excluded)',
      'identical body semantics to sub 0x00/0x09-0x10; only the sub byte differs',
    ]),
    notes: Object.freeze(['normalized 0..1 in the value field (library-captured FM3 gain sweep)']),
  }),
  Object.freeze({
    subOp: SUB_SHARED_SCRATCH_WRITE,
    id: 'func:0x01/sub:0x70',
    title: 'Write the shared scratch word 0xC56C6C20 (status stays non-zero)',
    direction: GEN3_WRITE_DIRECTION,
    deviceExecution: GEN3_WRITE_DEVICE_EXECUTION,
    evidence: 'catalogue-static' as const,
    catalogueEvidence: 'statically-identified' as const,
    catalogueValidatedModels: Object.freeze([]),
    crossDevice: 'blocked' as const,
    valueEncoding: 'u32-opaque' as const,
    requestBytes: 23 as const,
    replyBytes: 23 as const,
    statusRule: 'nonzero-is-not-failure' as const,
    sideEffects: Object.freeze(['writes a word shared with the front-panel UI']),
    hazards: Object.freeze([
      'NOT a private client scratch pad: the front panel writes the same cell, so values fight',
      'never in a read-only allowlist',
      'the reply carries a non-zero validity word (normally 5) — do not treat that as failure',
    ]),
    notes: Object.freeze([
      'the value is written verbatim with no range check; its MEANING is not decoded (kept opaque)',
    ]),
  }),
  Object.freeze({
    subOp: SUB_CONTROL_EVENT_ACTION,
    id: 'func:0x01/sub:0x81',
    title: 'Control-event ACTION (refresh + emit UI event 0x1B if not playing)',
    direction: GEN3_WRITE_DIRECTION,
    deviceExecution: GEN3_WRITE_DEVICE_EXECUTION,
    evidence: 'catalogue-static' as const,
    catalogueEvidence: 'statically-identified' as const,
    catalogueValidatedModels: Object.freeze([]),
    crossDevice: 'blocked' as const,
    valueEncoding: 'none' as const,
    requestBytes: 23 as const,
    replyBytes: 23 as const,
    statusRule: 'zero-is-accepted' as const,
    sideEffects: Object.freeze([
      'calls the refresh routine; if the low word != 1 it emits control event 0x1B (UI dirty/notify)',
    ]),
    hazards: Object.freeze([
      "an ACTION that looks like a successful read of zero: a client cannot tell 'performed' from 'suppressed'",
      'must never be marked read in an allowlist',
    ]),
    notes: Object.freeze([
      'the sub-op is 0x81, so its two wire septets are 01 01 (the 7-bit trap); no request fields',
    ]),
  }),
]);

/** Write ops known to the catalogue but deliberately NOT exposed here, with the reason. */
export interface Gen3UnqualifiedWrite {
  readonly id: string;
  readonly func: number;
  readonly subOp: number | null;
  readonly reason: string;
}

/**
 * Unqualified / out-of-package writes. None of these has a builder anywhere in
 * this module; listing them keeps "not implemented" auditable instead of
 * silently absent.
 */
export const GEN3_UNQUALIFIED_WRITES: readonly Gen3UnqualifiedWrite[] = Object.freeze([
  Object.freeze({
    id: 'func:0x01/sub:0x10',
    func: 0x01,
    subOp: 0x10,
    reason:
      'the catalogue contradicts itself (operation title "transaction-end marker" vs its own collision ' +
      'table "looper control group", D-05); the shipped looper reading is a different scope',
  }),
  Object.freeze({
    id: 'func:0x01/sub:0x33',
    func: 0x01,
    subOp: 0x33,
    reason: 'field assignment is UNVERIFIED in the catalogue; no clear-companion capture exists',
  }),
  Object.freeze({
    id: 'func:0x01/sub:0x37',
    func: 0x01,
    subOp: 0x37,
    reason: 'the meaning of the derived word is not established (no blocker assigned)',
  }),
  Object.freeze({
    id: 'func:0x01/sub:0x39',
    func: 0x01,
    subOp: 0x39,
    reason: 'M-08: opaque 32-bit object handle; referent and bit layout unknown',
  }),
  Object.freeze({
    id: 'func:0x01/sub:0x56',
    func: 0x01,
    subOp: 0x56,
    reason: 'BL-03 / M-08: 32-byte label payload semantics blocked',
  }),
  Object.freeze({
    id: 'func:0x01/sub:0x7B',
    func: 0x01,
    subOp: 0x7b,
    reason: 'M-08: value-only reply proven, flag-word bit layout unknown',
  }),
  Object.freeze({
    id: 'func:0x01/sub:forwarded-generic',
    func: 0x01,
    subOp: null,
    reason: 'M-08: the generic forwarded namespace cannot be allowlisted; 8 of 14 resolved sub-ops are writes',
  }),
  Object.freeze({
    id: 'func:0x01/sub:0x13',
    func: 0x01,
    subOp: 0x13,
    reason: 'GET bypass sub-op is Hypothesis only; the SET verb is 0x12 (implemented above)',
  }),
  Object.freeze({
    id: 'func:0x01/sub:0x17',
    func: 0x01,
    subOp: 0x17,
    reason: 'GET channel sub-op is Hypothesis only; the supported channel write is func 0x0B',
  }),
  Object.freeze({
    id: 'func:0x5A/0x5B/0x5C',
    func: 0x5a,
    subOp: null,
    reason: 'the FM3 127-entry function table has no handler (status 5); III/FM9 are unclaimed',
  }),
  Object.freeze({
    id: 'func:0x7A/0x7B/0x7C',
    func: 0x7a,
    subOp: null,
    reason: 'user-cab device restore is gated (USER_CAB_DEVICE_RESTORE_GATE); the 0x7C footer commits',
  }),
  Object.freeze({
    id: 'restore/upload families (0x51-0x53, 0x74-0x79, 0x5D-0x5F, 0x6A-0x6C, 0x71-0x73)',
    func: 0x51,
    subOp: null,
    reason: 'needs the host→device transfer state machine, ack/commit and abort/timeout (PACKAGE 11)',
  }),
  Object.freeze({
    id: 'func:0x7D/0x7E/0x7F',
    func: 0x7d,
    subOp: null,
    reason: 'firmware image transfer is deliberately never implemented (denylist predicate only)',
  }),
]);

/** Resolve a typed-write contract by its logical sub-op, or `undefined`. */
export function gen3TypedWriteContract(subOp: number): Gen3TypedWriteContract | undefined {
  return GEN3_TYPED_WRITE_CONTRACTS.find((contract) => contract.subOp === subOp);
}

function requireTypedWriteContract(subOp: number, what: string): Gen3TypedWriteContract {
  const contract = gen3TypedWriteContract(subOp);
  if (!contract) {
    throw new Error(
      `${what}: sub-op 0x${subOp.toString(16)} is not a qualified typed write ` +
        '(see GEN3_UNQUALIFIED_WRITES for the gated ops)',
    );
  }
  return contract;
}

function hex(value: number): string {
  return `0x${(value & 0xff).toString(16).padStart(2, '0')}`;
}

/**
 * Validate a field the catalogue only types as 2x7 and does not give a semantic
 * range for (the optional/ignored eid/pid of a write that does not resolve a
 * block). The 14-bit wire bound is the only contract claim; no block range is
 * invented here.
 */
function assert14BitField(value: number, name: string, what: string): void {
  if (!Number.isInteger(value) || value < 0 || value > 0x3fff) {
    throw new Error(`${what}: ${name} ${value} is not a 14-bit field (0..0x3FFF)`);
  }
}

/**
 * Validate the catalogue's effect-id contract for the shared typed block:
 * global 0, ordinary 1..0x13F, or an alias 0x400..0x440 (unmapped by -0x300).
 */
export function assertGen3TypedEffectId(effectId: number, what: string): void {
  if (!Number.isInteger(effectId)) {
    throw new Error(`${what}: effect id ${effectId} is not an integer`);
  }
  if (effectId === GEN3_EFFECT_ID_GLOBAL) return;
  if (effectId >= GEN3_EFFECT_ID_MIN && effectId <= GEN3_EFFECT_ID_MAX) return;
  if (effectId >= GEN3_EFFECT_ID_ALIAS_MIN && effectId <= GEN3_EFFECT_ID_ALIAS_MAX) return;
  throw new Error(
    `${what}: effect id ${hex(effectId)} is outside the catalogue's block contract ` +
      `(0, ${GEN3_EFFECT_ID_MIN}..${hex(GEN3_EFFECT_ID_MAX)}, ` +
      `${hex(GEN3_EFFECT_ID_ALIAS_MIN)}..${hex(GEN3_EFFECT_ID_ALIAS_MAX)})`,
  );
}

/**
 * Validate the catalogue's param-id contract: below the block's pid count
 * (0..0x103), or one of the reserved system pids (0x3FAC..0x3FC6).
 */
export function assertGen3TypedParamId(paramId: number, what: string): void {
  if (!Number.isInteger(paramId)) {
    throw new Error(`${what}: param id ${paramId} is not an integer`);
  }
  if (paramId >= 0 && paramId <= GEN3_PARAM_ID_MAX) return;
  if (paramId >= GEN3_PARAM_ID_RESERVED_MIN && paramId <= GEN3_PARAM_ID_RESERVED_MAX) return;
  throw new Error(
    `${what}: param id ${hex(paramId)} is outside the catalogue's contract ` +
      `(0..${hex(GEN3_PARAM_ID_MAX)} or reserved ${hex(GEN3_PARAM_ID_RESERVED_MIN)}..` +
      `${hex(GEN3_PARAM_ID_RESERVED_MAX)})`,
  );
}

/** A typed SET value: the same 32 wire bits, read as a u32 or as a float32. */
export type Gen3TypedSetValue =
  | { readonly kind: 'u32'; readonly value: number }
  | { readonly kind: 'f32'; readonly value: number };

function encodeTypedValue(value: Gen3TypedSetValue, what: string): number {
  if (value.kind === 'u32') {
    if (!Number.isInteger(value.value) || value.value < 0 || value.value > 0xffffffff) {
      throw new Error(`${what}: u32 value ${value.value} is not a 32-bit unsigned integer`);
    }
    return value.value;
  }
  if (value.kind === 'f32') {
    if (typeof value.value !== 'number' || !Number.isFinite(value.value)) {
      throw new Error(`${what}: f32 value ${value.value} is not a finite number`);
    }
    // The 5 septets carry the IEEE-754 bits; 1.0 and 0x3F800000 are the same wire word.
    return float32Bits(value.value);
  }
  throw new Error(`${what}: unknown value kind ${(value as { kind?: string }).kind}`);
}

/**
 * Build one typed SET request (`0x00` / `0x0A`-`0x0F`). The six-field layout is
 * the catalogue's; `f5` and `len` stay zero and no payload is emitted, so the
 * frame is exactly 23 bytes.
 */
export function buildTypedSetRequest(
  subOp: number,
  effectId: number,
  paramId: number,
  value: Gen3TypedSetValue,
  model: number,
  what = 'buildTypedSetRequest',
): number[] {
  assertGen3Model(model, what);
  if (!GEN3_TYPED_SET_VALUE_SUBOPS.includes(subOp)) {
    throw new Error(
      `${what}: sub-op 0x${subOp.toString(16)} is not one of the typed SET value groups ` +
        '(0x00, 0x0A-0x0F)',
    );
  }
  requireTypedWriteContract(subOp, what);
  assertGen3TypedEffectId(effectId, what);
  assertGen3TypedParamId(paramId, what);
  return buildFunc1Request({
    model,
    subOp,
    effectId,
    paramId,
    value: encodeTypedValue(value, what),
  });
}

/** `0x00` — value SET through the shared block (D-04 catalogue form). */
export function buildTypedSetGroup00(
  effectId: number,
  paramId: number,
  value: Gen3TypedSetValue,
  model: number,
): number[] {
  return buildTypedSetRequest(SUB_TYPED_SET_00, effectId, paramId, value, model, 'buildTypedSetGroup00');
}

/** `0x0A` — typed SET group 0x0A. */
export function buildTypedSetGroup0A(
  effectId: number,
  paramId: number,
  value: Gen3TypedSetValue,
  model: number,
): number[] {
  return buildTypedSetRequest(SUB_TYPED_SET_0A, effectId, paramId, value, model, 'buildTypedSetGroup0A');
}

/** `0x0B` — typed SET group 0x0B. */
export function buildTypedSetGroup0B(
  effectId: number,
  paramId: number,
  value: Gen3TypedSetValue,
  model: number,
): number[] {
  return buildTypedSetRequest(SUB_TYPED_SET_0B, effectId, paramId, value, model, 'buildTypedSetGroup0B');
}

/** `0x0C` — typed SET group 0x0C. */
export function buildTypedSetGroup0C(
  effectId: number,
  paramId: number,
  value: Gen3TypedSetValue,
  model: number,
): number[] {
  return buildTypedSetRequest(SUB_TYPED_SET_0C, effectId, paramId, value, model, 'buildTypedSetGroup0C');
}

/** `0x0D` — typed SET group 0x0D. */
export function buildTypedSetGroup0D(
  effectId: number,
  paramId: number,
  value: Gen3TypedSetValue,
  model: number,
): number[] {
  return buildTypedSetRequest(SUB_TYPED_SET_0D, effectId, paramId, value, model, 'buildTypedSetGroup0D');
}

/** `0x0E` — typed SET group 0x0E. */
export function buildTypedSetGroup0E(
  effectId: number,
  paramId: number,
  value: Gen3TypedSetValue,
  model: number,
): number[] {
  return buildTypedSetRequest(SUB_TYPED_SET_0E, effectId, paramId, value, model, 'buildTypedSetGroup0E');
}

/** `0x0F` — typed SET group 0x0F. */
export function buildTypedSetGroup0F(
  effectId: number,
  paramId: number,
  value: Gen3TypedSetValue,
  model: number,
): number[] {
  return buildTypedSetRequest(SUB_TYPED_SET_0F, effectId, paramId, value, model, 'buildTypedSetGroup0F');
}

/**
 * `0x52` — continuous SET. The value is `float32(normalized)` with `normalized`
 * in [0, 1] (the captured FM3 gain-sweep convention; the catalogue calls this
 * the continuous form of the same shared block).
 */
export function buildTypedSetContinuous(
  effectId: number,
  paramId: number,
  normalized: number,
  model: number,
): number[] {
  const what = 'buildTypedSetContinuous';
  assertGen3Model(model, what);
  if (typeof normalized !== 'number' || !Number.isFinite(normalized) || normalized < 0 || normalized > 1) {
    throw new Error(`${what}: normalized value ${normalized} is outside the continuous SET range 0..1`);
  }
  assertGen3TypedEffectId(effectId, what);
  assertGen3TypedParamId(paramId, what);
  return buildFunc1Request({ model, subOp: SUB_TYPED_SET_CONTINUOUS, effectId, paramId, value: float32Bits(normalized) });
}

/**
 * `0x12` — SET_BYPASS. `paramId` defaults to 0, the value observed in the
 * editor path; `bypassed` is the 0/1 state.
 */
export function buildSetBypass(
  effectId: number,
  bypassed: boolean,
  model: number,
  paramId = 0,
): number[] {
  const what = 'buildSetBypass';
  assertGen3Model(model, what);
  if (typeof bypassed !== 'boolean') {
    throw new Error(`${what}: bypass state must be a boolean (0/1 on the wire), got ${typeof bypassed}`);
  }
  assertGen3TypedEffectId(effectId, what);
  // The pid is optional and only observed as 0; the catalogue gives it no block
  // range for this op, so only the 14-bit wire bound is enforced.
  assert14BitField(paramId, 'param id', what);
  return buildFunc1Request({
    model,
    subOp: SUB_SET_BYPASS,
    effectId,
    paramId,
    value: bypassed ? 1 : 0,
  });
}

/**
 * `0x70` — write the shared scratch word. The catalogue defines no range check
 * and does not decode the word's meaning, so the caller supplies the opaque u32
 * verbatim; `effectId`/`paramId` are optional and default to 0.
 */
export function buildScratchWordWrite(
  value: number,
  model: number,
  effectId = 0,
  paramId = 0,
): number[] {
  const what = 'buildScratchWordWrite';
  assertGen3Model(model, what);
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    throw new Error(`${what}: value ${value} is not a 32-bit unsigned integer`);
  }
  // The handler ignores eid/pid; the catalogue types them 2x7 and gives no
  // semantic range, so only the wire bound is enforced.
  assert14BitField(effectId, 'effect id', what);
  assert14BitField(paramId, 'param id', what);
  return buildFunc1Request({ model, subOp: SUB_SHARED_SCRATCH_WRITE, effectId, paramId, value });
}

/**
 * `0x81` — control-event ACTION. No request fields; the sub-op logical value is
 * 0x81 and therefore travels as the two septets `01 01` (the container's
 * `encodeSubOp14`).
 */
export function buildControlEventAction(model: number): number[] {
  const what = 'buildControlEventAction';
  assertGen3Model(model, what);
  return buildFunc1Request({ model, subOp: SUB_CONTROL_EVENT_ACTION });
}

/** A decoded typed-write reply (the func-1 echo, 23 B, no payload). */
export interface Gen3TypedWriteReply {
  readonly model: number;
  readonly subOp: number;
  readonly effectId: number;
  readonly paramId: number;
  /** The value word the device reports AFTER the callback. */
  readonly valueU32: number;
  /** The same bits read as an IEEE-754 float32. */
  readonly valueF32: number;
  readonly status: number;
  /** `false` only when the op's status rule says a non-zero word is a failure. */
  readonly accepted: boolean;
  /** Human name of `status`, when the catalogue defines one. */
  readonly statusName?: string;
  /** Always the resolved contract (direction/execution metadata included). */
  readonly contract: Gen3TypedWriteContract;
}

/** Optional correlation constraints for {@link parseTypedWriteReply}. */
export interface Gen3TypedWriteMatch {
  /** Require this model byte. */
  readonly model?: number;
  /** Require this echoed effect id. */
  readonly effectId?: number;
  /** Require this echoed param id. */
  readonly paramId?: number;
}

/**
 * Decode one typed-write reply through the canonical func-1 parser: strict
 * framing, checksum, `len = 0` and the echoed sub/eid/pid are all validated.
 *
 * The 0x70 catalogue rule is honoured: its reply deliberately keeps a non-zero
 * validity word, so `accepted` stays `true` and the word is reported for
 * information only. Every other op accepts only validity 0.
 */
export function parseTypedWriteReply(
  frame: ArrayLike<number>,
  subOp: number,
  match: Gen3TypedWriteMatch = {},
  what = 'parseTypedWriteReply',
): Gen3TypedWriteReply {
  const contract = requireTypedWriteContract(subOp, what);
  const reply = parseFunc1Reply(
    frame,
    {
      subOp,
      payloadLength: 0,
      ...(match.model !== undefined ? { model: match.model } : {}),
      ...(match.effectId !== undefined ? { effectId: match.effectId } : {}),
      ...(match.paramId !== undefined ? { paramId: match.paramId } : {}),
    },
    what,
  );
  const statusName = func1StatusName(reply.status);
  const accepted = contract.statusRule === 'nonzero-is-not-failure' ? true : reply.status === 0;
  return {
    model: reply.model,
    subOp: reply.subOp,
    effectId: reply.effectId,
    paramId: reply.paramId,
    valueU32: reply.valueU32,
    valueF32: reply.valueF32,
    status: reply.status,
    accepted,
    ...(statusName !== undefined ? { statusName } : {}),
    contract,
  };
}

/** Options for the shared `0x64` acknowledgement channel. */
export interface Gen3WriteAckOptions {
  /**
   * The model byte the ack frame carries. Defaults to the FM3 firmware
   * constant 0x11 — the only model the channel is proven on. Do NOT pass the
   * request model here: the ack model is not the addressed model.
   */
  readonly expectedAckModel?: number;
}

/**
 * Decode the `0x64` acknowledgement for a func-1 typed write. The echoed
 * function byte MUST be 0x01; a frame echoing any other function is rejected.
 */
export function parseTypedWriteAck(
  frame: ArrayLike<number>,
  options: Gen3WriteAckOptions = {},
  what = 'parseTypedWriteAck',
): Gen3Ack {
  const ack = parseGen3Ack(
    frame,
    options.expectedAckModel !== undefined ? { expectedModel: options.expectedAckModel } : {},
    what,
  );
  if (ack.echoedFunction !== 0x01) {
    throw new Error(
      `${what}: the 0x64 frame echoes function ${hex(ack.echoedFunction)}, not the func-1 write (0x01)`,
    );
  }
  return ack;
}

/** A write acknowledgement from either catalogue channel. */
export type Gen3TypedWriteAcknowledgement =
  | {
      readonly channel: 'func1-reply';
      readonly accepted: boolean;
      readonly reply: Gen3TypedWriteReply;
    }
  | {
      readonly channel: 'func-0x64';
      readonly accepted: boolean;
      readonly ack: Gen3Ack;
    };

/**
 * Decode whichever acknowledgement the device sent: the func-1 echo (validity
 * word) or the 0x64 error channel (dispatcher/handler code). Any other frame is
 * rejected.
 */
export function parseTypedWriteAcknowledgement(
  frame: ArrayLike<number>,
  subOp: number,
  match: Gen3TypedWriteMatch & Gen3WriteAckOptions = {},
  what = 'parseTypedWriteAcknowledgement',
): Gen3TypedWriteAcknowledgement {
  if (frame.length > 5 && frame[0] === 0xf0 && frame[5] === 0x64) {
    const ack = parseTypedWriteAck(
      frame,
      match.expectedAckModel !== undefined ? { expectedAckModel: match.expectedAckModel } : {},
      what,
    );
    return { channel: 'func-0x64', accepted: ack.outcome === 'accepted', ack };
  }
  const reply = parseTypedWriteReply(frame, subOp, match, what);
  return { channel: 'func1-reply', accepted: reply.accepted, reply };
}
