/**
 * Gen-3 top-level WRITE codecs: `func 0x04` (SysEx re-emit) and `func 0x14`
 * (tempo SET). PACKAGE 10.
 *
 * THIS MODULE BUILDS AND PARSES BYTES ONLY. It has no transport, never sends,
 * and exposes no device handle. Every contract carries:
 *
 *     direction:         'write'
 *     deviceExecution:   'requires-operator-authorization'
 *
 * ── func 0x04 — SysEx re-emit / injection primitive ────────────────────────
 *
 * RESOLVED by the firmware decode (U2 `ops/04-sysex-reemit.md`): the handler
 * re-frames the bytes after the func byte as one self-checksummed SysEx
 * message and queues it on the device's MIDI OUT. It is a framing primitive,
 * NOT a dump request (that is `func 0x03`).
 *
 *   request   F0 00 01 74 <model> 04 <payload 1..0x12D> <cs> F7
 *   emitted   F0 <payload> <recomputed xor> F7        (no acknowledgement)
 *
 * The device DROPS the host's checksum byte, recomputes XOR over `F0 + payload`
 * and appends F7. The handler returns no code, so the `0x64` ack path never
 * fires: a client gets NO reply. `previewSysexReemitFrame` computes the emitted
 * frame offline (pure bytes) so a caller can inspect what WOULD go out.
 *
 * SIDE EFFECT (must be surfaced by any consumer): publishes arbitrary 7-bit
 * data to whatever is on the device's MIDI OUT; a physical loopback cable (or a
 * second gen-3 unit) feeds it back. It must stay out of read-only allowlists and
 * automated probing.
 *
 * ── func 0x14 — tempo ──────────────────────────────────────────────────────
 *
 *   request   F0 00 01 74 <model> 14 <tempoLo> <tempoHi> <cs> F7
 *   reply     F0 00 01 74 <model> 14 <tempoLo> <tempoHi> <cs> F7
 *
 * BPM ORDER RESOLVED — LSB-FIRST (lo, hi): the catalogue's request decode is
 * `val = buf[6] | (buf[7] << 7)` with `0x3FFF` = GET, and the grammar names the
 * field `<tempoLo> <tempoHi>`. The in-tree contradiction is the fn-0x03 comment
 * calling MSB-first a "family tempo convention": that statement is about the
 * `0x03` preset-slot field (its own capture is MSB-first) and does not extend to
 * `0x14`. This module emits `encode14(bpm)` = `[lo, hi]`.
 *
 * FM3 GATING — the catalogue records the SET as hardware-refuted on FM3 fw13
 * ("does not take"); FM3-Edit writes tempo as a fn-1 typed SET at eid 2 /
 * pid 0x20 (float32 BPM). `buildSetTempoRequest` therefore REFUSES the FM3 and
 * points at that path. Axe-Fx III and FM9 are allowed (the instruction keeps
 * their path correct) but are NOT claimed as validated: no receipt exists, so
 * the contract stays `catalogue-static`.
 *
 * EVIDENCE DISCIPLINE: no write receipt exists in this campaign. The catalogue
 * marks the 0x14 GET reply physical-device-validated on FM3; the SET is not.
 *
 * Pure code, browser-safe, transport-independent: builds and parses bytes only.
 */
import { fractalChecksum } from '../../shared/checksum.js';
import { decode14, encode14 } from '../../shared/septet16.js';
import { parseGen3Ack } from './ack.js';
import type { Gen3Ack } from './ack.js';
import { GEN3_WRITE_DEVICE_EXECUTION, GEN3_WRITE_DIRECTION } from './writeOps.js';
import type { Gen3WriteDeviceExecution, Gen3WriteDirection } from './writeOps.js';
import { assertGen3Model, MODEL_AXE_FX_III, MODEL_FM3, MODEL_FM9 } from './telemetry.js';
import type { Gen3Evidence } from './telemetry.js';

/** Top-level function: SysEx re-emit / injection primitive. */
export const FUNC_SYSEX_REEMIT = 0x04;
/** Top-level function: tempo get/set. */
export const FUNC_TEMPO = 0x14;

/** `0x3FFF` in the tempo field means GET, not a BPM. */
export const TEMPO_GET_SENTINEL = 0x3fff;
/** Largest value the SET form may carry (the GET sentinel is excluded). */
export const TEMPO_SET_MAX_BPM = 0x3ffe;

/**
 * payload bounds for `func 0x04`. The catalogue states payload 1..0x12F; the
 * firmware guard (`n + 1 > 0x130` with `n = len - 6`, `len` = total frame bytes)
 * caps the emitted frame at 0x130 bytes, i.e. payload <= 0x12D. This module
 * enforces the INTERSECTION (the stricter firmware bound) rather than the
 * catalogue's looser one; it never widens what the handler accepts.
 */
export const GEN3_REEMIT_MIN_PAYLOAD_BYTES = 1;
export const GEN3_REEMIT_MAX_PAYLOAD_BYTES = 0x12d;
/** Smallest/largest complete request frame the bounds above allow. */
export const GEN3_REEMIT_MIN_FRAME_BYTES = GEN3_REEMIT_MIN_PAYLOAD_BYTES + 8;
export const GEN3_REEMIT_MAX_FRAME_BYTES = GEN3_REEMIT_MAX_PAYLOAD_BYTES + 8;

/** Models whose fn-0x14 SET is refused (hardware-refuted on FM3 fw13). */
export const GEN3_TEMPO_SET_REFUSED_MODELS: readonly number[] = Object.freeze([MODEL_FM3]);
/** Models the fn-0x14 SET path is kept available for (catalogue-static, unclaimed). */
export const GEN3_TEMPO_SET_ALLOWED_MODELS: readonly number[] = Object.freeze([MODEL_AXE_FX_III, MODEL_FM9]);

/** One top-level write, as catalogued, with this campaign's evidence statement. */
export interface Gen3FuncWriteContract {
  readonly func: number;
  readonly id: string;
  readonly title: string;
  readonly direction: Gen3WriteDirection;
  readonly deviceExecution: Gen3WriteDeviceExecution;
  /** No write receipt exists for either op in this campaign. */
  readonly evidence: 'catalogue-static';
  /** The catalogue's own hardware facet (a capture claim, not our receipt). */
  readonly catalogueEvidence: Gen3Evidence;
  /** What the device sends back, per the catalogue. */
  readonly acknowledgement: 'none' | 'func-reply-or-ack';
  /** Cross-device evidence (the catalogue's independent facet). */
  readonly crossDevice: Gen3Evidence;
  /** Models this builder refuses outright. */
  readonly refusedModels: readonly number[];
  /** Models this builder may emit for (never a validation claim). */
  readonly allowedModels: readonly number[];
  readonly sideEffects: readonly string[];
  readonly hazards: readonly string[];
  readonly notes: readonly string[];
}

/** The two top-level writes this module implements. */
export const GEN3_FUNC_WRITE_CONTRACTS: readonly Gen3FuncWriteContract[] = Object.freeze([
  Object.freeze({
    func: FUNC_SYSEX_REEMIT,
    id: 'func:0x04',
    title: 'SysEx re-emit / injection primitive (re-frames host bytes onto the device MIDI OUT)',
    direction: GEN3_WRITE_DIRECTION,
    deviceExecution: GEN3_WRITE_DEVICE_EXECUTION,
    evidence: 'catalogue-static' as const,
    catalogueEvidence: 'statically-identified' as const,
    acknowledgement: 'none' as const,
    crossDevice: 'blocked' as const,
    refusedModels: Object.freeze([]),
    allowedModels: Object.freeze([]),
    sideEffects: Object.freeze([
      'publishes an arbitrary self-checksummed SysEx frame to whatever is on the device MIDI OUT',
      'no re-entry into the device parser unless a physical loopback cable is fitted',
    ]),
    hazards: Object.freeze([
      'arbitrary 7-bit data can be emitted to downstream gear',
      'feedback loop risk if MIDI OUT is patched back to the device (or into another gen-3 unit)',
      'MUST be excluded from any read-only allowlist and from automated probing',
    ]),
    notes: Object.freeze([
      'the handler returns no code, so no ack is possible; there is no reply frame at all',
      'request payload bounds are the intersection of the catalogue (1..0x12F) and the firmware guard (<=0x12D)',
      'FM3 static evidence only; no other model is claimed (cross-device Blocked)',
    ]),
  }),
  Object.freeze({
    func: FUNC_TEMPO,
    id: 'func:0x14',
    title: 'Tempo SET (BPM as 2x7 LSB-first; 0x3FFF is the GET sentinel)',
    direction: GEN3_WRITE_DIRECTION,
    deviceExecution: GEN3_WRITE_DEVICE_EXECUTION,
    evidence: 'catalogue-static' as const,
    catalogueEvidence: 'statically-identified' as const,
    acknowledgement: 'func-reply-or-ack' as const,
    crossDevice: 'blocked' as const,
    refusedModels: Object.freeze([MODEL_FM3]),
    allowedModels: Object.freeze([MODEL_AXE_FX_III, MODEL_FM9]),
    sideEffects: Object.freeze(['a successful SET would change the global tempo']),
    hazards: Object.freeze([
      'on FM3 fw13 the fn 0x14 SET is ignored/refused — refused by this builder',
      'no FM9/III SET receipt exists; the path is kept correct, not claimed validated',
    ]),
    notes: Object.freeze([
      'BPM order resolved to LSB-first: val = buf[6] | (buf[7] << 7) (catalogue request decode)',
      'no BPM range is defined by the catalogue; only the 14-bit field and the GET sentinel are enforced',
    ]),
  }),
]);

/** Resolve a top-level write contract by function byte, or `undefined`. */
export function gen3FuncWriteContract(func: number): Gen3FuncWriteContract | undefined {
  return GEN3_FUNC_WRITE_CONTRACTS.find((contract) => contract.func === func);
}

function hex(value: number): string {
  return `0x${(value & 0xff).toString(16).padStart(2, '0')}`;
}

function to7BitBytes(payload: ArrayLike<number>, what: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < payload.length; i++) {
    const byte = payload[i] ?? 0;
    if (!Number.isInteger(byte) || byte < 0 || byte > 0x7f) {
      throw new Error(`${what}: payload byte ${i} (${hex(byte)}) is not a 7-bit SysEx data byte`);
    }
    bytes.push(byte);
  }
  return bytes;
}

/** One complete top-level frame: `F0 00 01 74 <model> <func> <payload> <xor> F7`. */
function buildTopLevelFrame(model: number, func: number, payload: readonly number[], what: string): number[] {
  assertGen3Model(model, what);
  const body = [0xf0, 0x00, 0x01, 0x74, model, func, ...payload];
  return [...body, fractalChecksum(body), 0xf7];
}

function assertReemitPayload(payload: ArrayLike<number>, what: string): number[] {
  if (payload.length < GEN3_REEMIT_MIN_PAYLOAD_BYTES) {
    throw new Error(
      `${what}: func 0x04 needs at least ${GEN3_REEMIT_MIN_PAYLOAD_BYTES} payload byte; got ${payload.length}`,
    );
  }
  if (payload.length > GEN3_REEMIT_MAX_PAYLOAD_BYTES) {
    throw new Error(
      `${what}: payload ${payload.length} bytes exceeds the accepted maximum ` +
        `${GEN3_REEMIT_MAX_PAYLOAD_BYTES} (firmware guard 0x130-byte emitted frame)`,
    );
  }
  return to7BitBytes(payload, what);
}

/**
 * Build a `func 0x04` request that asks the device to re-emit `payload` as one
 * SysEx frame on its MIDI OUT.
 *
 * `payload` is the frame BODY — the bytes that follow the emitted `F0` and
 * precede the recomputed checksum (typically starting with a manufacturer id,
 * e.g. `00 01 74 …`). `F0`/`F7` are not legal payload bytes (they are not
 * 7-bit) and are refused. THIS IS A SIDE-EFFECTING WRITE: see the module note.
 */
export function buildSysexReemitRequest(
  payload: Uint8Array | readonly number[],
  model: number,
): number[] {
  const what = 'buildSysexReemitRequest';
  return buildTopLevelFrame(model, FUNC_SYSEX_REEMIT, assertReemitPayload(payload, what), what);
}

/**
 * Offline preview of the frame the device WOULD emit for this payload:
 * `F0 <payload> <XOR over F0+payload> F7`. Pure computation — nothing is sent.
 */
export function previewSysexReemitFrame(payload: Uint8Array | readonly number[]): number[] {
  const bytes = assertReemitPayload(payload, 'previewSysexReemitFrame');
  const body = [0xf0, ...bytes];
  return [...body, fractalChecksum(body), 0xf7];
}

/**
 * `func 0x04` has NO acknowledgement: the handler queues the frame and returns
 * without a code, so the ack-on-error path never fires. This function exists so
 * the negative contract is executable — it always throws, naming the reason,
 * instead of leaving a caller to wait for a reply that cannot arrive.
 */
export function parseSysexReemitAck(_frame?: ArrayLike<number>, what = 'parseSysexReemitAck'): never {
  throw new Error(
    `${what}: func 0x04 has no reply and no ack — the handler returns no code, so a 0x64 frame ` +
      'will never arrive; observe the effect on the device MIDI OUT instead',
  );
}

/**
 * Build a `func 0x14` tempo SET (`<tempoLo> <tempoHi>`, LSB-first).
 *
 * Refused: the FM3 (the SET is hardware-refuted there; use the fn-1 typed SET at
 * eid 2 / pid 0x20) and any model other than the III/FM9 (no evidence at all).
 * Allowed: Axe-Fx III and FM9, without a validation claim.
 */
export function buildSetTempoRequest(bpm: number, model: number): number[] {
  const what = 'buildSetTempoRequest';
  assertGen3Model(model, what);
  if (model === MODEL_FM3) {
    throw new Error(
      `${what}: the fn 0x14 tempo SET does not take on the FM3 (fw13, hardware-refuted); ` +
        'write tempo through the fn-1 typed SET at eid 2 / pid 0x20 (float32 BPM) instead',
    );
  }
  if (!GEN3_TEMPO_SET_ALLOWED_MODELS.includes(model)) {
    throw new Error(
      `${what}: model ${hex(model)} is not qualified for the fn 0x14 SET; only the Axe-Fx III and ` +
        'FM9 path is kept (catalogue-static, no receipt)',
    );
  }
  if (!Number.isInteger(bpm) || bpm < 0 || bpm > TEMPO_SET_MAX_BPM) {
    throw new Error(
      `${what}: bpm ${bpm} is not an integer in 0..${TEMPO_SET_MAX_BPM} ` +
        `(0x${TEMPO_GET_SENTINEL.toString(16)} is the GET sentinel, not a BPM)`,
    );
  }
  return buildTopLevelFrame(model, FUNC_TEMPO, encode14(bpm), what);
}

/** A decoded `func 0x14` reply. */
export interface Gen3TempoReply {
  readonly model: number;
  /** The current tempo in BPM. */
  readonly bpm: number;
  /** The two wire septets (`lo`, `hi`) exactly as received. */
  readonly septets: readonly [number, number];
}

/** Optional correlation constraints for {@link parseTempoReply}. */
export interface Gen3TempoMatch {
  /** Require this model byte. */
  readonly model?: number;
  /** Require this BPM (a SET echo is the request value). */
  readonly expectedBpm?: number;
}

/**
 * Decode one `func 0x14` reply (10 bytes). Strict: framing, registered model,
 * function byte, 7-bit data, XOR7 checksum, and the GET sentinel is rejected as
 * a tempo. LSB-first: `bpm = lo | (hi << 7)`.
 */
export function parseTempoReply(
  frame: ArrayLike<number>,
  match: Gen3TempoMatch = {},
  what = 'parseTempoReply',
): Gen3TempoReply {
  if (frame.length !== 10) {
    throw new Error(`${what}: frame is ${frame.length} bytes; a func 0x14 frame is exactly 10`);
  }
  if (frame[0] !== 0xf0) throw new Error(`${what}: expected F0, got ${hex(frame[0] ?? 0)}`);
  if ((frame[1] ?? 0) !== 0x00 || (frame[2] ?? 0) !== 0x01 || (frame[3] ?? 0) !== 0x74) {
    throw new Error(`${what}: manufacturer id is not 00 01 74`);
  }
  const model = frame[4] ?? 0;
  assertGen3Model(model, what);
  if (match.model !== undefined && model !== match.model) {
    throw new Error(`${what}: model ${hex(model)} != expected ${hex(match.model)}`);
  }
  if (frame[5] !== FUNC_TEMPO) throw new Error(`${what}: function ${hex(frame[5] ?? 0)} != 0x14`);
  if (frame[frame.length - 1] !== 0xf7) {
    throw new Error(`${what}: expected F7, got ${hex(frame[frame.length - 1] ?? 0)}`);
  }
  for (let i = 1; i < frame.length - 2; i++) {
    const byte = frame[i] ?? 0;
    if (byte > 0x7f) throw new Error(`${what}: byte ${hex(byte)} at ${i} is not 7-bit`);
  }
  const checksumIndex = frame.length - 2;
  const expectedChecksum = fractalChecksum(Array.from(frame).slice(0, checksumIndex));
  if (((frame[checksumIndex] ?? 0) & 0x7f) !== expectedChecksum) {
    throw new Error(
      `${what}: checksum mismatch (expected ${hex(expectedChecksum)}, got ${hex(frame[checksumIndex] ?? 0)})`,
    );
  }
  const lo = frame[6] ?? 0;
  const hi = frame[7] ?? 0;
  const bpm = decode14(lo, hi);
  if (bpm === TEMPO_GET_SENTINEL) {
    throw new Error(`${what}: 0x${TEMPO_GET_SENTINEL.toString(16)} is the GET sentinel, not a tempo`);
  }
  if (match.expectedBpm !== undefined && bpm !== match.expectedBpm) {
    throw new Error(`${what}: tempo ${bpm} != expected ${match.expectedBpm}`);
  }
  return { model, bpm, septets: [lo, hi] };
}

/**
 * Decode the `0x64` acknowledgement for a `func 0x14` request. The echoed
 * function byte MUST be 0x14; a frame echoing any other function is rejected.
 */
export function parseTempoAck(
  frame: ArrayLike<number>,
  options: { readonly expectedAckModel?: number } = {},
  what = 'parseTempoAck',
): Gen3Ack {
  const ack = parseGen3Ack(
    frame,
    options.expectedAckModel !== undefined ? { expectedModel: options.expectedAckModel } : {},
    what,
  );
  if (ack.echoedFunction !== FUNC_TEMPO) {
    throw new Error(
      `${what}: the 0x64 frame echoes function ${hex(ack.echoedFunction)}, not 0x14`,
    );
  }
  return ack;
}

/** A `func 0x14` acknowledgement from either catalogue channel. */
export type Gen3TempoAcknowledgement =
  | { readonly channel: 'func-reply'; readonly accepted: boolean; readonly reply: Gen3TempoReply }
  | { readonly channel: 'func-0x64'; readonly accepted: boolean; readonly ack: Gen3Ack };

/**
 * Decode whichever acknowledgement the device sent for a tempo request: the
 * func-0x14 echo or the `0x64` error channel. A SET is accepted when the echo
 * carries the requested BPM; a `0x64` code 0 is accepted.
 */
export function parseTempoAcknowledgement(
  frame: ArrayLike<number>,
  match: Gen3TempoMatch & { readonly expectedAckModel?: number } = {},
  what = 'parseTempoAcknowledgement',
): Gen3TempoAcknowledgement {
  if (frame.length > 5 && frame[0] === 0xf0 && frame[5] === 0x64) {
    const ack = parseTempoAck(
      frame,
      match.expectedAckModel !== undefined ? { expectedAckModel: match.expectedAckModel } : {},
      what,
    );
    return { channel: 'func-0x64', accepted: ack.outcome === 'accepted', ack };
  }
  return { channel: 'func-reply', accepted: true, reply: parseTempoReply(frame, match, what) };
}
