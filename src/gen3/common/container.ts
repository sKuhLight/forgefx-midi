/**
 * THE gen-3 func-1 container — one canonical encoder for the request frame and
 * one strict decoder for the reply frame, plus the sub-op septet encoder.
 *
 * Contract (canonical spec `gen3-protocol-spec.json` v2.0.0, `gen3.envelope` +
 * `func1.request` / `func1.reply`):
 *
 *   request   F0 00 01 74 <model> 01 | sub:2x7 | effectId:2x7 | paramId:2x7 |
 *             value:5x7 | f5:2x7 | len:2x7 | payload:<ceil(len*8/7)> septets |
 *             cs F7
 *
 *   reply     F0 00 01 74 <model> 01 | sub:2x7 | eid_echo:2x7 | pid_echo:2x7 |
 *             value:5x7 | status:2x7 | len:2x7 | payload | cs F7
 *
 * Every field is 7-bit; each 14-bit word is little-endian septet order; `value`
 * is five LSB-first septets (`shared/septet32`); the payload is ONE continuous
 * MSB-first septet stream (`shared/septetStream`) whose RAW byte count is the
 * `len` field. A `len`-0 reply is exactly 23 bytes; the length law is
 * `21 + ceil(len*8/7) + 2`.
 *
 * THE 7-BIT TRAP — `encodeSubOp14`: the sub-op field is a 14-bit word, so a
 * logical sub-op ≥ 0x80 travels as TWO septets:
 *
 *     0x9B -> 1B 01      0x9F -> 1F 01      0xA0 -> 20 01
 *
 * A bare `9B` byte is masked to `0x1B` by the device, which then executes the
 * adjacent command instead of failing (hardware-proven: the FM3 echoed
 * `1B 01` for the CPU-mute read and dispatched `0x1B`, not `0x9B`). Every
 * builder here goes through `encodeSubOp14`, so a `>0x7F` sub-op cannot be
 * emitted single-byte by accident.
 *
 * CONSOLIDATION STATUS (audit defect D-08, package 4): the five historical
 * func-1 envelope authors now build through this module —
 * `gen3/axe-fx-iii/setParam.ts`, `gen3/axe-fx-iii/telemetry.ts`,
 * `gen3/axe-fx-iii/readPolls.ts`, `cache/gen3WalkModel.ts`, `cache/liveWalk.ts`
 * — and `gen3/axe-fx-iii/gridLayout.ts` reaches it via
 * `gen3/common/statusRecord.ts`. Their pre-migration frames are pinned in
 * `test/gen3/common/func1-consolidation.test.ts`. The 0x35 routing tail, which
 * looks like a hand-packed edge record, is the canonical 8-to-7 encoding of a
 * declared 2-byte payload (see `buildSetGridRouting`).
 *
 * Pure code, browser-safe, transport-independent: builds and parses bytes only.
 */
import { fractalChecksum } from '../../shared/checksum.js';
import { decode14, encode14 } from '../../shared/septet16.js';
import { decode5SeptetFloat32, pack5Septet32, unpack5Septet32 } from '../../shared/septet32.js';
import { decodeSeptetStream, encodeSeptetStream, septetStreamLength } from '../../shared/septetStream.js';
import { requireDeviceModel } from './model.js';
import { assertGen3ParameterPlane, isGen3ParameterPlaneModel } from './plane.js';

export const SYSEX_START = 0xf0;
export const SYSEX_END = 0xf7;
export const FRACTAL_MANUFACTURER_ID: readonly [number, number, number] = [0x00, 0x01, 0x74];

/** Top-level function byte of the nested parameter/telemetry machine. */
export const FUNC_PARAMETER = 0x01;

/** Request header bytes AFTER the function byte: sub(2) eid(2) pid(2) value(5) f5(2) len(2). */
export const FUNC1_REQUEST_HEADER_BYTES = 15;
/** Reply bytes before the payload septets, from `F0` through the `len` field. */
export const FUNC1_REPLY_HEADER_BYTES = 21;
/** Smallest possible func-1 frame: either direction with `len = 0`. */
export const FUNC1_MIN_FRAME_BYTES = 23;

/**
 * func-1 validity word (reply bytes 17..18). The device flags a value it has
 * already decided not to trust; a client that ignores this reads garbage.
 * Codes are the catalogue's `error_and_validity_codes` set.
 */
export const FUNC1_STATUS = Object.freeze({
  OK: 0,
  INTERNAL_INITIAL: 1,
  BLOCK_UNRESOLVED: 2,
  PID_OUT_OF_RANGE: 3,
  SUB_OP_DECLINED: 5,
});

/** Human name of a func-1 validity word, or `undefined` for an unknown code. */
export function func1StatusName(status: number): string | undefined {
  return Object.entries(FUNC1_STATUS).find(([, code]) => code === status)?.[0];
}

function hex(n: number): string {
  return `0x${(n & 0xff).toString(16).padStart(2, '0')}`;
}

/**
 * Validate a REQUIRED model byte against the capability registry (0x10/0x11/
 * 0x12/0x14/0x15). Deliberately no default: never guess a device. An unknown
 * byte throws `UnsupportedModelError` (W-CORE C2).
 *
 * This is the ENVELOPE gate only — all five devices share the frame envelope.
 * The fn-1 builder/parser additionally require the model's PARAMETER plane
 * (`assertGen3ParameterPlane`, W-CORE C7), so this function must not be used as
 * the only gate on a func-1 path.
 */
export function assertModelByte(model: number, what: string): void {
  requireDeviceModel(model, what);
}

/**
 * Encode a logical sub-op as its TWO wire septets (the 7-bit trap fix).
 *
 * `0x9B -> [0x1B, 0x01]`, `0x9F -> [0x1F, 0x01]`, `0xA0 -> [0x20, 0x01]`, and
 * every value < 0x80 -> `[value, 0x00]` (the device always reads the field as
 * a 14-bit word; a captured `0x4B` request carries `4B 00`).
 */
export function encodeSubOp14(subOp: number): [number, number] {
  if (!Number.isInteger(subOp) || subOp < 0 || subOp > 0x3fff) {
    throw new Error(`encodeSubOp14: sub-op ${subOp} is not a 14-bit field`);
  }
  return encode14(subOp);
}

/** Decode the two wire septets of the sub-op field back to its logical value. */
export function decodeSubOp14(lo: number, hi: number): number {
  return decode14(lo, hi);
}

/** A func-1 request. Everything except `model`/`subOp` defaults to zero. */
export interface Func1Request {
  /**
   * Device model byte (`0x10` III, `0x11` FM3, `0x12` FM9). No default.
   * VP4 `0x14` and AM4 `0x15` are their OWN fn-1 planes and are refused by the
   * container (W-CORE C7/C13).
   */
  readonly model: number;
  /** Logical sub-op (0..0x3FFF); `>= 0x80` is encoded as two septets. */
  readonly subOp: number;
  /** Field 2 — effect/block id, or the `0x4C` meter group slot (0). */
  readonly effectId?: number;
  /** Field 3 — param id, or the `0x4C` meter index. */
  readonly paramId?: number;
  /** Field 4 — 32-bit value word (5 septets). */
  readonly value?: number;
  /** Field 5 — the trailing 14-bit word after `value`. */
  readonly tail?: number;
  /** Raw payload bytes; `len` is derived from the length (max 0x3FFF bytes). */
  readonly payload?: Uint8Array | readonly number[];
}

/**
 * Build one complete, checksummed func-1 request (23 bytes when `payload` is
 * empty). All wire fields are validated before a byte is produced.
 *
 * THROWS `PlaneMismatchError` for an AM4 (`0x15`) or VP4 (`0x14`) model: neither
 * speaks this sub-op-header layout (AM4 has a five-field action header; VP4 has
 * a five-field length header and a `len`-based read/write selector). W-CORE
 * C7/C13.
 */
export function buildFunc1Request(request: Func1Request): number[] {
  const { model, subOp, effectId = 0, paramId = 0, value = 0, tail = 0, payload } = request;
  assertModelByte(model, 'buildFunc1Request');
  assertGen3ParameterPlane(model, 'buildFunc1Request');
  const sub = encodeSubOp14(subOp);
  const eid = encode14(effectId);
  const pid = encode14(paramId);
  const val = pack5Septet32(value);
  const f5 = encode14(tail);
  const raw = payload ? Uint8Array.from(payload) : new Uint8Array(0);
  if (raw.length > 0x3fff) {
    throw new Error(`buildFunc1Request: payload length ${raw.length} exceeds the 14-bit len field`);
  }
  const body = [
    SYSEX_START,
    ...FRACTAL_MANUFACTURER_ID,
    model,
    FUNC_PARAMETER,
    ...sub,
    ...eid,
    ...pid,
    ...val,
    ...f5,
    ...encode14(raw.length),
    ...encodeSeptetStream(raw),
  ];
  return [...body, fractalChecksum(body), SYSEX_END];
}

/** A decoded func-1 reply. `payloadBytes` is the unpacked raw payload. */
export interface Func1Reply {
  readonly model: number;
  /** Logical sub-op (the two wire septets decoded). */
  readonly subOp: number;
  /** Echoed field 2. */
  readonly effectId: number;
  /** Echoed field 3. */
  readonly paramId: number;
  /** Field 4 as an unsigned 32-bit word. */
  readonly valueU32: number;
  /** Field 4 reinterpreted as an IEEE-754 float32. */
  readonly valueF32: number;
  /** Validity word (see `FUNC1_STATUS`); non-zero means the value is not trustworthy. */
  readonly status: number;
  /** Declared payload byte count (the `len` field). */
  readonly payloadLength: number;
  /** Declared payload bytes, unpacked from the septet stream. */
  readonly payloadBytes: Uint8Array;
  /** The wire septets that carried the payload (length `ceil(payloadLength*8/7)`). */
  readonly payloadSeptets: readonly number[];
  /** Total frame length in bytes, including `F0`/`F7`. */
  readonly length: number;
}

/** Optional correlation constraints for {@link parseFunc1Reply}. */
export interface Func1ReplyMatch {
  /** Require this model byte. */
  readonly model?: number;
  /** Require this logical sub-op. */
  readonly subOp?: number;
  /** Require this echoed effect id. */
  readonly effectId?: number;
  /** Require this echoed param id. */
  readonly paramId?: number;
  /** Require this declared payload byte count. */
  readonly payloadLength?: number;
}

function reject(what: string, why: string): never {
  throw new Error(`${what}: ${why}`);
}

/**
 * Decode and STRICTLY validate one func-1 reply frame.
 *
 * Rejects: wrong framing/manufacturer id, a non-`0x01` function byte, a 7-bit
 * violation, a checksum mismatch (compared masked, as the receiver does), a
 * `len` that does not match the frame length exactly, a truncated payload, and
 * any correlation field that disagrees with `match`.
 *
 * Also rejects a model whose PARAMETER plane is not a gen-3 fn-1 plane — an AM4
 * (`0x15`) action-header frame would otherwise decode `pidLow` as the sub-op
 * (W-CORE C7; throws `PlaneMismatchError`).
 */
export function parseFunc1Reply(
  frame: ArrayLike<number>,
  match: Func1ReplyMatch = {},
  what = 'parseFunc1Reply',
): Func1Reply {
  if (frame.length < FUNC1_MIN_FRAME_BYTES) {
    reject(what, `frame is ${frame.length} bytes; a func-1 frame is at least ${FUNC1_MIN_FRAME_BYTES}`);
  }
  if (frame[0] !== SYSEX_START) reject(what, `expected F0, got ${hex(frame[0] ?? 0)}`);
  if (frame[frame.length - 1] !== SYSEX_END) reject(what, `expected F7, got ${hex(frame[frame.length - 1] ?? 0)}`);
  for (let i = 0; i < FRACTAL_MANUFACTURER_ID.length; i++) {
    if (frame[1 + i] !== FRACTAL_MANUFACTURER_ID[i]) reject(what, 'manufacturer id is not 00 01 74');
  }
  const model = frame[4] ?? 0;
  assertModelByte(model, what);
  assertGen3ParameterPlane(model, what);
  if (match.model !== undefined && model !== match.model) {
    reject(what, `model ${hex(model)} != expected ${hex(match.model)}`);
  }
  if (frame[5] !== FUNC_PARAMETER) reject(what, `function ${hex(frame[5] ?? 0)} != 0x01`);

  for (let i = 6; i < frame.length - 2; i++) {
    const byte = frame[i] ?? 0;
    if (byte > 0x7f) reject(what, `byte ${hex(byte)} at ${i} is not 7-bit`);
  }

  const subOp = decodeSubOp14(frame[6] ?? 0, frame[7] ?? 0);
  const effectId = decode14(frame[8] ?? 0, frame[9] ?? 0);
  const paramId = decode14(frame[10] ?? 0, frame[11] ?? 0);
  const valueU32 = unpack5Septet32(frame[12] ?? 0, frame[13] ?? 0, frame[14] ?? 0, frame[15] ?? 0, frame[16] ?? 0);
  const valueF32 = decode5SeptetFloat32(frame[12] ?? 0, frame[13] ?? 0, frame[14] ?? 0, frame[15] ?? 0, frame[16] ?? 0);
  const status = decode14(frame[17] ?? 0, frame[18] ?? 0);
  const payloadLength = decode14(frame[19] ?? 0, frame[20] ?? 0);

  const expectedLength = FUNC1_REPLY_HEADER_BYTES + septetStreamLength(payloadLength) + 2;
  if (frame.length !== expectedLength) {
    reject(what, `length ${frame.length} != ${expectedLength} for declared payload ${payloadLength}`);
  }
  const checksumIndex = frame.length - 2;
  const expectedChecksum = fractalChecksum(Array.from(frame).slice(0, checksumIndex));
  if (((frame[checksumIndex] ?? 0) & 0x7f) !== expectedChecksum) {
    reject(what, `checksum mismatch (expected ${hex(expectedChecksum)}, got ${hex(frame[checksumIndex] ?? 0)})`);
  }

  const payloadSeptets: number[] = [];
  for (let i = FUNC1_REPLY_HEADER_BYTES; i < checksumIndex; i++) payloadSeptets.push(frame[i] ?? 0);
  const payloadBytes = decodeSeptetStream(payloadSeptets, payloadLength);
  if (payloadBytes.length !== payloadLength) {
    reject(what, `payload truncated: ${payloadBytes.length} of ${payloadLength} bytes`);
  }

  if (match.subOp !== undefined && subOp !== match.subOp) {
    reject(what, `sub-op ${hex(subOp)} != expected ${hex(match.subOp)}`);
  }
  if (match.effectId !== undefined && effectId !== match.effectId) {
    reject(what, `effect id ${effectId} != expected ${match.effectId}`);
  }
  if (match.paramId !== undefined && paramId !== match.paramId) {
    reject(what, `param id ${paramId} != expected ${match.paramId}`);
  }
  if (match.payloadLength !== undefined && payloadLength !== match.payloadLength) {
    reject(what, `payload length ${payloadLength} != expected ${match.payloadLength}`);
  }

  return {
    model,
    subOp,
    effectId,
    paramId,
    valueU32,
    valueF32,
    status,
    payloadLength,
    payloadBytes,
    payloadSeptets,
    length: frame.length,
  };
}

/** True when `frame` parses as a func-1 reply satisfying `match` (never throws). */
export function isFunc1Reply(frame: ArrayLike<number>, match: Func1ReplyMatch = {}): boolean {
  try {
    parseFunc1Reply(frame, match);
    return true;
  } catch {
    return false;
  }
}

/**
 * Read the logical sub-op of any gen-3 func-1 frame — request OR reply — with
 * NO other validation. Useful for dispatch/telemetry routing where the frame's
 * direction is not yet known; use `parseFunc1Reply` before trusting a value.
 *
 * Returns `null` for a model whose parameter plane is not a gen-3 fn-1 plane
 * (AM4 `0x15`): its bytes 6..7 are `pidLow`, not a sub-op, so reporting them as
 * a sub-op would be a silent misroute (W-CORE C7). An unknown model byte also
 * returns `null`.
 */
export function func1SubOpOf(frame: ArrayLike<number>): number | null {
  if (frame.length < 8 || frame[0] !== SYSEX_START || frame[5] !== FUNC_PARAMETER) return null;
  if (!isGen3ParameterPlaneModel(frame[4] ?? 0)) return null;
  const lo = frame[6] ?? 0;
  const hi = frame[7] ?? 0;
  if (lo > 0x7f || hi > 0x7f) return null;
  return decodeSubOp14(lo, hi);
}
