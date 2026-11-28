/**
 * Gen-3 func-1 sub-op 0x00 READ side — PACKAGE 13.
 *
 * This is the other half of audit defect D-04. Package 10 fixed the SET path to
 * the catalogue's shared-block form; this module adds the READ path for the SAME
 * catalogue operation (`func:0x01/sub:0x00`, "typed-parameter group 0x00 (block
 * value read + conditional block callback)").
 *
 *   request   the canonical func-1 container, sub `00 00`:
 *             F0 00 01 74 <model> 01 | 00 00 | eid:2x7 | pid:2x7 |
 *             value:5x7 | f5:2x7 | 00 00 | cs F7              (23 bytes)
 *
 *   reply     F0 00 01 74 <model> 01 | 00 00 | eid_echo | pid_echo |
 *             value:5x7 | status:2x7 | len:2x7 | cs F7        (23 bytes)
 *
 * RECONCILIATION WITH PACKAGE 10
 *
 *   The READ request is BYTE-IDENTICAL to `buildTypedSetGroup00` — the firmware
 *   has ONE handler for `0x00 / 0x09-0x10 / 0x52`, and the only difference
 *   between "read" and "set" is whether the environment installs the block
 *   callback at `block+0x14C`. There is therefore exactly ONE encoder: this
 *   builder delegates to the package-10 one. The reply parser is the read-side
 *   view of the same 23-byte echo: the returned value is the POST-callback
 *   table word `block->0x158[paramId]`, not the request value.
 *
 * D-04 DIVERGENCE — THE READ-HALF RESOLUTION
 *
 *   `src/cache/liveWalk.ts` historically read sub 0x00 as a formatted-value
 *   STRING (a payload-bearing reply). The catalogue's handler decode is
 *   instruction-exact: the reply carries `len = 0` and the value in the 5x7
 *   field. This codec implements the CATALOGUE form and REJECTS any reply whose
 *   declared payload is non-zero, so the walk's interpretation cannot silently
 *   pass through here. The walk path itself is left unchanged (separate
 *   surface, outside this package).
 *
 * NOT A SAFE READ
 *
 *   The catalogue classifies sub 0x00 as read-write and write-capable: when
 *   `block+0x14C` is installed, the request value is passed to it as a float
 *   and the block's change callback runs. Whether it is installed is
 *   runtime-only (M-15). This module therefore marks every request
 *   `readOnlySafe: false` and `deviceExecution: 'requires-operator-authorization'`;
 *   it must never enter a read-only allowlist. The catalogue also types the
 *   value field as required and defines no neutral read constant, so the builder
 *   requires the caller to supply the exact 5-septet word — it does not invent
 *   a "zero read" value.
 *
 * EVIDENCE DISCIPLINE: catalogue-static only for the read side; the campaign
 * holds no read capture for this sub-op (the catalogue's hardware facet is MED
 * and says 0x00/0x0A-0x0F are not separately exercised). No FM9/III claim.
 *
 * Pure code, browser-safe, transport-independent: builds and parses bytes only.
 */
import { func1StatusName, parseFunc1Reply } from './container.js';
import type { Func1Reply } from './container.js';
import { assertGen3Model } from './telemetry.js';
import type { Gen3Evidence } from './telemetry.js';
import { buildTypedSetGroup00, SUB_TYPED_SET_00 } from './writeOps.js';
import type {
  Gen3TypedSetValue,
  Gen3WriteDeviceExecution,
} from './writeOps.js';

/** func-1 sub-op: the read side of typed-parameter group 0x00. */
export const SUB_TYPED_READ_00 = SUB_TYPED_SET_00;

/** The operation is read-WRITE at the wire level; this module covers the read half. */
export const GEN3_TYPED_READ_DIRECTION = 'read-write' as const;
export type Gen3TypedReadDirection = typeof GEN3_TYPED_READ_DIRECTION;

/**
 * Execution gate for the read side. Per the catalogue, sub 0x00 is write-capable
 * through `block+0x14C`; a caller must hold operator authorization before it
 * transmits the request, exactly as for the package-10 SET.
 */
export const GEN3_TYPED_READ_DEVICE_EXECUTION: Gen3WriteDeviceExecution =
  'requires-operator-authorization';

/** This campaign's evidence class for the read side: the catalogue, no capture. */
export type Gen3TypedReadEvidence = 'catalogue-static';

/** The read-side contract for `func:0x01/sub:0x00`. */
export interface Gen3TypedReadContract {
  readonly subOp: number;
  readonly id: string;
  readonly title: string;
  readonly direction: Gen3TypedReadDirection;
  readonly deviceExecution: Gen3WriteDeviceExecution;
  /** False: the same request may invoke the block change callback (M-15). */
  readonly readOnlySafe: false;
  readonly evidence: Gen3TypedReadEvidence;
  /** The catalogue's response-framing facet. */
  readonly catalogueEvidence: Gen3Evidence;
  /** The catalogue's payload-field-semantics facet. */
  readonly payloadFieldSemantics: Gen3Evidence;
  readonly crossDevice: Gen3Evidence;
  /** Always 23 B: the request has no payload. */
  readonly requestBytes: 23;
  /** Always 23 B: the reply has no payload (`len = 0`). */
  readonly replyBytes: 23;
  /** The catalogue types the value field as required; no neutral read constant exists. */
  readonly requestValueRequired: true;
  readonly sideEffects: readonly string[];
  readonly hazards: readonly string[];
  readonly notes: readonly string[];
}

/** The one read side this package implements. */
export const GEN3_TYPED_READ_CONTRACTS: readonly Gen3TypedReadContract[] = Object.freeze([
  Object.freeze({
    subOp: SUB_TYPED_READ_00,
    id: 'func:0x01/sub:0x00',
    title: 'typed-parameter group 0x00 (post-callback block value read)',
    direction: GEN3_TYPED_READ_DIRECTION,
    deviceExecution: GEN3_TYPED_READ_DEVICE_EXECUTION,
    readOnlySafe: false as const,
    evidence: 'catalogue-static' as const,
    catalogueEvidence: 'statically-identified' as const,
    payloadFieldSemantics: 'statically-identified' as const,
    crossDevice: 'statically-identified' as const,
    requestBytes: 23 as const,
    replyBytes: 23 as const,
    requestValueRequired: true as const,
    sideEffects: Object.freeze([
      'may invoke the block change callback with the request value as a float',
      'when block+0x14C is null it degenerates to a plain value-table read',
    ]),
    hazards: Object.freeze([
      'MUST never enter a read-only allowlist: write-capable through block+0x14C',
      'whether block+0x14C is installed is runtime-only and cannot be decided statically (M-15)',
      'the 45 s burst bookkeeping is shared; 0x09/0x10 are the burst begin/end markers',
    ]),
    notes: Object.freeze([
      'D-04 read half resolved to the catalogue form: len = 0 and the 5x7 value field, not a formatted-value string',
      'the reply value is the POST-callback table word block->0x158[paramId], not the request value',
      'the request is byte-identical to the package-10 SET builder (one handler, one encoder)',
    ]),
  }),
]);

/** Resolve the typed read contract by sub-op, or `undefined`. */
export function gen3TypedReadContract(subOp: number): Gen3TypedReadContract | undefined {
  return GEN3_TYPED_READ_CONTRACTS.find((contract) => contract.subOp === subOp);
}

function requireTypedReadContract(subOp: number, what: string): Gen3TypedReadContract {
  const contract = gen3TypedReadContract(subOp);
  if (!contract) {
    throw new Error(
      `${what}: sub-op 0x${subOp.toString(16)} has no read-side codec (only 0x00 is implemented in package 13)`,
    );
  }
  return contract;
}

/**
 * Build the sub-0x00 read request.
 *
 * Byte-identical to `buildTypedSetGroup00` — the same shared block, the same
 * six-field container — but named for the read intent. `value` is REQUIRED
 * because the catalogue does not define a neutral read word; pass the exact
 * 5-septet word the caller wants transmitted. Expect the block callback to run
 * when `block+0x14C` is installed (M-15).
 */
export function buildTypedValueReadRequest(
  effectId: number,
  paramId: number,
  value: Gen3TypedSetValue,
  model: number,
): number[] {
  const what = 'buildTypedValueReadRequest';
  assertGen3Model(model, what);
  requireTypedReadContract(SUB_TYPED_READ_00, what);
  return buildTypedSetGroup00(effectId, paramId, value, model);
}

/** A decoded sub-0x00 read reply (the func-1 echo, 23 B, no payload). */
export interface Gen3TypedValueReadReply {
  readonly model: number;
  readonly subOp: number;
  readonly effectId: number;
  readonly paramId: number;
  /** The post-callback table word `block->0x158[paramId]`, read as u32. */
  readonly valueU32: number;
  /** The same bits read as an IEEE-754 float32 (param-dependent; both are reported). */
  readonly valueF32: number;
  /** The func-1 validity word (0 ok / 2 block unresolved / 3 pid out of range / 5 declined). */
  readonly status: number;
  /** True only when the validity word is 0 — a non-zero word means the value is not trustworthy. */
  readonly accepted: boolean;
  /** Human name of `status`, when the catalogue defines one. */
  readonly statusName?: string;
  /** Always 0 for this op: the D-04 formatted-string form is rejected. */
  readonly payloadLength: 0;
  readonly contract: Gen3TypedReadContract;
}

/** Optional correlation constraints for {@link parseTypedValueReadReply}. */
export interface Gen3TypedValueReadMatch {
  /** Require this model byte. */
  readonly model?: number;
  /** Require this echoed effect id. */
  readonly effectId?: number;
  /** Require this echoed param id. */
  readonly paramId?: number;
}

/**
 * Decode one sub-0x00 read reply through the canonical func-1 parser: strict
 * framing, checksum, the 0x00 echo, `len = 0` and the echoed eid/pid are all
 * validated. A reply carrying a payload (the D-04 formatted-value-string
 * reading) is REJECTED.
 */
export function parseTypedValueReadReply(
  frame: ArrayLike<number>,
  match: Gen3TypedValueReadMatch = {},
  what = 'parseTypedValueReadReply',
): Gen3TypedValueReadReply {
  const contract = requireTypedReadContract(SUB_TYPED_READ_00, what);
  const reply: Func1Reply = parseFunc1Reply(
    frame,
    {
      subOp: SUB_TYPED_READ_00,
      payloadLength: 0,
      ...(match.model !== undefined ? { model: match.model } : {}),
      ...(match.effectId !== undefined ? { effectId: match.effectId } : {}),
      ...(match.paramId !== undefined ? { paramId: match.paramId } : {}),
    },
    what,
  );
  const statusName = func1StatusName(reply.status);
  return {
    model: reply.model,
    subOp: reply.subOp,
    effectId: reply.effectId,
    paramId: reply.paramId,
    valueU32: reply.valueU32,
    valueF32: reply.valueF32,
    status: reply.status,
    accepted: reply.status === 0,
    ...(statusName !== undefined ? { statusName } : {}),
    payloadLength: 0,
    contract,
  };
}

/**
 * True when `frame` parses as a sub-0x00 read reply satisfying `match` (never
 * throws). Structural only: a well-formed reply with a non-zero validity word
 * still returns `true`; check `accepted` before trusting the value.
 */
export function isTypedValueReadReply(
  frame: ArrayLike<number>,
  match: Gen3TypedValueReadMatch = {},
): boolean {
  try {
    parseTypedValueReadReply(frame, match);
    return true;
  } catch {
    return false;
  }
}
