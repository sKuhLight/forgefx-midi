/**
 * Gen-3 `func 0x01 sub 0x69..0x6D` — the bulk-transfer SESSION peeks (read-only),
 * built on the canonical shared func-1 container (`./container.ts`).
 *
 * Contract: `gen3-protocol-spec.json` v2.0.0 operations `func:0x01/sub:0x69`…
 * `0x6D`, derived from Worker U4's instruction-exact decode of tableB
 * `0xC441BE5C..BEA8`. These are the read side a host needs before it may drive
 * any upload family; the transfer WRITES (`func 0x5D-0x5F`, `0x6A-0x6C`,
 * `0x71-0x73`) are deliberately NOT part of this module.
 *
 *   request   23 B: only the sub-op; eid/pid/value/f5/len are all ignored (0)
 *   reply     23 B: the 5-septet value word carries the session field, len 0
 *
 *   0x69 STATE       u8  at 0xC45F2531: 0 idle / 1 active / 2 error / 3 complete
 *   0x6A MODE        u8  at 0xC45F2530: 3 for a func-0x5D session, else the
 *                                     begin frame's buf[8]
 *   0x6B TOTAL SIZE  u32 at 0xC45F2534: 28-bit for 0x5D, 14-bit otherwise
 *   0x6C CURSOR      u32 at 0xC45F2538: bytes in packed mode, 4-byte words otherwise
 *   0x6D AUX         u32 at 0xC45F253C, initialised 0
 *
 * THE CONFORMANCE VECTOR — these handlers DELIBERATELY never clear the reply
 * validity word, so the value is normally transmitted with a NON-ZERO status.
 * A parser that required status 0 (as every other read codec here does) would
 * reject every real reply. This module therefore accepts the catalogue's
 * validity set {0, 2, 3, 5} and reports `statusWordCleared` explicitly. The
 * hazard is part of the contract: a client cannot use the status word to tell
 * "idle" from "could not answer"; it must correlate and treat the value as
 * unvouched-for.
 *
 * "Outside a transfer these are self-identifying no-ops (value + invalid
 * status). They cannot start, advance or abort a transfer."
 *
 * EVIDENCE CLASS: FM3 static firmware only (`fm3-static-firmware`). Never read
 * on hardware (`hardware_validation = Blocked/Unresolved`); no transfer was ever
 * run on hardware. FM9/III are NOT claimed (`cross_device = Blocked/Unresolved`).
 *
 * Pure code, browser-safe, transport-independent: builds and parses bytes only.
 */
import { buildFunc1Request, func1StatusName, parseFunc1Reply } from './container.js';
import type { Func1Reply } from './container.js';
import { assertGen3Model, MODEL_FM3 } from './telemetry.js';

/** func-1 sub-op: transfer session STATE. */
export const SUB_TRANSFER_SESSION_STATE_READ = 0x69;
/** func-1 sub-op: transfer session MODE. */
export const SUB_TRANSFER_SESSION_MODE_READ = 0x6a;
/** func-1 sub-op: transfer TOTAL SIZE. */
export const SUB_TRANSFER_SESSION_TOTAL_READ = 0x6b;
/** func-1 sub-op: transfer CURSOR. */
export const SUB_TRANSFER_SESSION_CURSOR_READ = 0x6c;
/** func-1 sub-op: transfer AUX word. */
export const SUB_TRANSFER_SESSION_AUX_READ = 0x6d;

/** The catalogue's state ordinals (`u8 at 0xC45F2531`). */
export const GEN3_TRANSFER_SESSION_STATES: readonly string[] = Object.freeze([
  'idle',
  'active',
  'error',
  'complete',
]);

/** Reply validity codes these handlers may carry (`0` included, `1` excluded). */
export const GEN3_TRANSFER_SESSION_STATUS_CODES: readonly number[] = Object.freeze([0, 2, 3, 5]);

/** Why `statusWordCleared` is normally false on these reads. */
export const GEN3_TRANSFER_SESSION_STATUS_NOTE =
  'these handlers never clear the validity word, so a well-formed reply normally carries status 5; ' +
  'the value is the global session field, but the device does not vouch for it';

/** What one peek returns: a u8 field or a u32 field. */
export type Gen3TransferSessionValueKind = 'u8-state' | 'u8-mode' | 'u32-total' | 'u32-cursor' | 'u32-aux';

/** One transfer-session peek, as catalogued. */
export interface Gen3TransferSessionContract {
  readonly subOp: number;
  readonly id: string;
  readonly title: string;
  /** Always 23 B: the request has no payload and no used fields. */
  readonly requestBytes: number;
  /** Always 23 B: the value fits the 5-septet field. */
  readonly replyBytes: number;
  /** Always 0: the reply has no payload. */
  readonly payloadBytes: number;
  readonly valueKind: Gen3TransferSessionValueKind;
  /** Persistent global the handler reads. */
  readonly sourceGlobal: string;
  /** Models this contract is evidence-backed on. FM3 only; no cross-device claim. */
  readonly validatedModels: readonly number[];
  readonly evidence: 'fm3-static-firmware';
  readonly unresolved: readonly string[];
}

/** The five read-only session peeks this module implements. */
export const GEN3_TRANSFER_SESSION_CONTRACTS: readonly Gen3TransferSessionContract[] = Object.freeze([
  Object.freeze({
    subOp: SUB_TRANSFER_SESSION_STATE_READ,
    id: 'func:0x01/sub:0x69',
    title: 'Bulk-transfer session peek: transfer session STATE',
    requestBytes: 23,
    replyBytes: 23,
    payloadBytes: 0,
    valueKind: 'u8-state',
    sourceGlobal: '0xC45F2531',
    validatedModels: Object.freeze([MODEL_FM3]),
    evidence: 'fm3-static-firmware',
    unresolved: Object.freeze(['any state ordinal above 3 (the catalogue defines only 0..3)']),
  }),
  Object.freeze({
    subOp: SUB_TRANSFER_SESSION_MODE_READ,
    id: 'func:0x01/sub:0x6A',
    title: 'Bulk-transfer session peek: transfer session MODE',
    requestBytes: 23,
    replyBytes: 23,
    payloadBytes: 0,
    valueKind: 'u8-mode',
    sourceGlobal: '0xC45F2530',
    validatedModels: Object.freeze([MODEL_FM3]),
    evidence: 'fm3-static-firmware',
    unresolved: Object.freeze(['the full mode-byte vocabulary (only "3 = func-0x5D session" is catalogued)']),
  }),
  Object.freeze({
    subOp: SUB_TRANSFER_SESSION_TOTAL_READ,
    id: 'func:0x01/sub:0x6B',
    title: 'Bulk-transfer session peek: transfer TOTAL SIZE',
    requestBytes: 23,
    replyBytes: 23,
    payloadBytes: 0,
    valueKind: 'u32-total',
    sourceGlobal: '0xC45F2534',
    validatedModels: Object.freeze([MODEL_FM3]),
    evidence: 'fm3-static-firmware',
    unresolved: Object.freeze([
      'whether a given value is 28-bit (0x5D) or 14-bit (other families); read 0x6A to know the mode',
    ]),
  }),
  Object.freeze({
    subOp: SUB_TRANSFER_SESSION_CURSOR_READ,
    id: 'func:0x01/sub:0x6C',
    title: 'Bulk-transfer session peek: transfer CURSOR',
    requestBytes: 23,
    replyBytes: 23,
    payloadBytes: 0,
    valueKind: 'u32-cursor',
    sourceGlobal: '0xC45F2538',
    validatedModels: Object.freeze([MODEL_FM3]),
    evidence: 'fm3-static-firmware',
    unresolved: Object.freeze(['the unit (bytes in packed mode, 4-byte words otherwise) depends on the mode read']),
  }),
  Object.freeze({
    subOp: SUB_TRANSFER_SESSION_AUX_READ,
    id: 'func:0x01/sub:0x6D',
    title: 'Bulk-transfer session peek: transfer AUX word',
    requestBytes: 23,
    replyBytes: 23,
    payloadBytes: 0,
    valueKind: 'u32-aux',
    sourceGlobal: '0xC45F253C',
    validatedModels: Object.freeze([MODEL_FM3]),
    evidence: 'fm3-static-firmware',
    unresolved: Object.freeze(['the AUX word meaning (initialised 0; no consumer is catalogued)']),
  }),
]);

/** The catalogued session peek for a logical sub-op, if it is one of the five. */
export function gen3TransferSessionContract(subOp: number): Gen3TransferSessionContract | undefined {
  return GEN3_TRANSFER_SESSION_CONTRACTS.find((contract) => contract.subOp === subOp);
}

/** Marker: every op in this module is a READ (there is no write half here). */
export const GEN3_TRANSFER_SESSION_READ_ONLY = true as const;

function requireContract(subOp: number, what: string): Gen3TransferSessionContract {
  const contract = gen3TransferSessionContract(subOp);
  if (!contract) {
    throw new Error(`${what}: sub-op 0x${subOp.toString(16)} is not a catalogued transfer-session read`);
  }
  return contract;
}

/**
 * Build one session peek (`0x69`..`0x6D`). The request is a bare 23-byte
 * func-1 frame: every field except the sub-op is zero, as the handlers ignore
 * them.
 */
export function buildTransferSessionPeek(subOp: number, model: number): number[] {
  assertGen3Model(model, 'buildTransferSessionPeek');
  requireContract(subOp, 'buildTransferSessionPeek');
  return buildFunc1Request({ model, subOp });
}

/** Build the transfer session STATE peek (`0x69`). */
export function buildTransferSessionStateRead(model: number): number[] {
  return buildTransferSessionPeek(SUB_TRANSFER_SESSION_STATE_READ, model);
}

/** Build the transfer session MODE peek (`0x6A`). */
export function buildTransferSessionModeRead(model: number): number[] {
  return buildTransferSessionPeek(SUB_TRANSFER_SESSION_MODE_READ, model);
}

/** Build the transfer TOTAL SIZE peek (`0x6B`). */
export function buildTransferSessionTotalRead(model: number): number[] {
  return buildTransferSessionPeek(SUB_TRANSFER_SESSION_TOTAL_READ, model);
}

/** Build the transfer CURSOR peek (`0x6C`). */
export function buildTransferSessionCursorRead(model: number): number[] {
  return buildTransferSessionPeek(SUB_TRANSFER_SESSION_CURSOR_READ, model);
}

/** Build the transfer AUX peek (`0x6D`). */
export function buildTransferSessionAuxRead(model: number): number[] {
  return buildTransferSessionPeek(SUB_TRANSFER_SESSION_AUX_READ, model);
}

/** Common shape of a decoded session peek. */
export interface Gen3TransferSessionPeek {
  readonly model: number;
  /** The logical sub-op that was answered (0x69..0x6D). */
  readonly subOp: number;
  /** The raw 5-septet value word, kept so nothing is silently truncated. */
  readonly valueU32: number;
  /** The reply validity word as received. */
  readonly status: number;
  /**
   * True only when the validity word is 0. On this family FALSE IS NORMAL: the
   * handlers deliberately leave the word non-zero, so the value is real but
   * unvouched-for (see `GEN3_TRANSFER_SESSION_STATUS_NOTE`).
   */
  readonly statusWordCleared: boolean;
}

/** A decoded transfer STATE peek (`0x69`). */
export interface Gen3TransferSessionState extends Gen3TransferSessionPeek {
  /** The raw u8 state ordinal. */
  readonly stateValue: number;
  /** `idle` / `active` / `error` / `complete`, or `null` for an unrecognised ordinal. */
  readonly state: string | null;
}

/** A decoded transfer MODE peek (`0x6A`). */
export interface Gen3TransferSessionMode extends Gen3TransferSessionPeek {
  /** The raw u8 mode byte. */
  readonly mode: number;
}

/** A decoded transfer TOTAL SIZE peek (`0x6B`). */
export interface Gen3TransferSessionTotal extends Gen3TransferSessionPeek {
  /** The u32 total (28-bit for a 0x5D session, 14-bit otherwise). */
  readonly totalSize: number;
}

/** A decoded transfer CURSOR peek (`0x6C`). */
export interface Gen3TransferSessionCursor extends Gen3TransferSessionPeek {
  /** The u32 cursor (bytes in packed mode, 4-byte words otherwise). */
  readonly cursor: number;
}

/** A decoded transfer AUX peek (`0x6D`). */
export interface Gen3TransferSessionAux extends Gen3TransferSessionPeek {
  /** The u32 auxiliary word (initialised 0). */
  readonly aux: number;
}

/**
 * Decode one session-peek reply. Unlike every other read codec here, a non-zero
 * validity word is accepted — but only from the catalogue's documented set
 * {0, 2, 3, 5}; a dispatcher code such as 1 is not a served reply.
 */
function decodeSessionReply(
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
  if (!GEN3_TRANSFER_SESSION_STATUS_CODES.includes(reply.status)) {
    const name = func1StatusName(reply.status);
    throw new Error(
      `${what}: validity ${reply.status}${name ? ` ${name}` : ''} is not a served transfer-session reply`,
    );
  }
  return reply;
}

function base(reply: Func1Reply, subOp: number): Gen3TransferSessionPeek {
  return {
    model: reply.model,
    subOp,
    valueU32: reply.valueU32,
    status: reply.status,
    statusWordCleared: reply.status === 0,
  };
}

function requireU8(reply: Func1Reply, what: string): number {
  if (reply.valueU32 > 0xff) {
    throw new Error(`${what}: value word ${reply.valueU32} does not fit the contract's u8 field`);
  }
  return reply.valueU32;
}

/** Decode a transfer STATE reply (`0x69`). */
export function parseTransferSessionState(
  frame: ArrayLike<number>,
  model?: number,
): Gen3TransferSessionState {
  const reply = decodeSessionReply(frame, SUB_TRANSFER_SESSION_STATE_READ, model, 'parseTransferSessionState');
  const stateValue = requireU8(reply, 'parseTransferSessionState');
  return { ...base(reply, SUB_TRANSFER_SESSION_STATE_READ), stateValue, state: GEN3_TRANSFER_SESSION_STATES[stateValue] ?? null };
}

/** Decode a transfer MODE reply (`0x6A`). */
export function parseTransferSessionMode(
  frame: ArrayLike<number>,
  model?: number,
): Gen3TransferSessionMode {
  const reply = decodeSessionReply(frame, SUB_TRANSFER_SESSION_MODE_READ, model, 'parseTransferSessionMode');
  return { ...base(reply, SUB_TRANSFER_SESSION_MODE_READ), mode: requireU8(reply, 'parseTransferSessionMode') };
}

/** Decode a transfer TOTAL SIZE reply (`0x6B`). */
export function parseTransferSessionTotal(
  frame: ArrayLike<number>,
  model?: number,
): Gen3TransferSessionTotal {
  const reply = decodeSessionReply(frame, SUB_TRANSFER_SESSION_TOTAL_READ, model, 'parseTransferSessionTotal');
  return { ...base(reply, SUB_TRANSFER_SESSION_TOTAL_READ), totalSize: reply.valueU32 };
}

/** Decode a transfer CURSOR reply (`0x6C`). */
export function parseTransferSessionCursor(
  frame: ArrayLike<number>,
  model?: number,
): Gen3TransferSessionCursor {
  const reply = decodeSessionReply(frame, SUB_TRANSFER_SESSION_CURSOR_READ, model, 'parseTransferSessionCursor');
  return { ...base(reply, SUB_TRANSFER_SESSION_CURSOR_READ), cursor: reply.valueU32 };
}

/** Decode a transfer AUX reply (`0x6D`). */
export function parseTransferSessionAux(
  frame: ArrayLike<number>,
  model?: number,
): Gen3TransferSessionAux {
  const reply = decodeSessionReply(frame, SUB_TRANSFER_SESSION_AUX_READ, model, 'parseTransferSessionAux');
  return { ...base(reply, SUB_TRANSFER_SESSION_AUX_READ), aux: reply.valueU32 };
}
