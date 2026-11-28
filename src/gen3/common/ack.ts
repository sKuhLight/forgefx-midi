/**
 * The gen-3 `func 0x64` error/acknowledgement channel — RESPONSE PARSER.
 *
 * This is a device→host frame only; there is no host request form (the device
 * emits it from the dispatcher and from handlers). Contract (`gen3-protocol-spec`
 * `errorCodes` / `func:0x64`, plus U1 §4.2 handler census):
 *
 *   F0 00 01 74 11 64 <orig_func> <code & 0x7F> <xor:7> F7      (10 bytes)
 *
 *   - the echoed byte is the REQUEST's function byte;
 *   - the code is 7-bit;
 *   - the model byte is the firmware constant `0x11` on the FM3 build, even when
 *     the request was addressed to `0x7F` (the broadcast sentinel);
 *   - the checksum is XOR7 over the first eight bytes.
 *
 * ACK SEMANTICS are per operation, not per frame: ack-always slots answer
 * `code 0` = accepted and non-zero = failed; ack-on-error slots are silent on
 * success and answer only on failure; some slots are silent forever. A code 0
 * frame is also what the dispatcher emits for a request addressed to `0x7F`,
 * which is never dispatched — the frame alone cannot distinguish "accepted"
 * from "broadcast not dispatched", so correlate by what you sent.
 *
 * CODE TABLE PROVENANCE — this is the FM3 fw13 firmware census (`U1 4.2`), not
 * the Axe-Edit III `MIDI_ERROR_*` string table. The two disagree for several
 * codes (e.g. code 6 is "preset slot magic mismatch" in the firmware census and
 * "invalid parameter id" in the editor's string table). Both are preserved:
 * the legacy editor-string-table helper stays
 * `gen3/axe-fx-iii/setParam.ts::describeMultipurposeResultCode`; THIS table is
 * the device-emitted meaning and never overwrites that surface. Codes the
 * catalogue marks UNRECONCILED stay marked here.
 *
 * EVIDENCE: static firmware decode + ACK census, FM3 only. No hardware receipt
 * is claimed for this parser and no FM9 / Axe-Fx III code table is claimed.
 *
 * Pure code, browser-safe, transport-independent: parses bytes only.
 */
import { fractalChecksum } from '../../shared/checksum.js';

/** Top-level function byte of the error/acknowledgement frame. */
export const FUNC_ERROR_ACK = 0x64;
/** Model byte the FM3 firmware emits in this frame (a constant, not the request's). */
export const GEN3_ACK_MODEL = 0x11;
/** Total frame length: `F0` + mfr + model + func + 2 data + checksum + `F7`. */
export const GEN3_ACK_FRAME_BYTES = 10;
/** Index of the echoed request function byte. */
export const GEN3_ACK_ECHOED_FUNC_INDEX = 6;
/** Index of the 7-bit result code. */
export const GEN3_ACK_CODE_INDEX = 7;

/** What a code means for a caller. */
export type Gen3AckOutcome = 'accepted' | 'rejected' | 'event' | 'unknown';

/** Where a code is emitted, per the catalogue. */
export type Gen3AckChannel = 'ack' | 'dispatcher' | 'handler' | 'func-0x0F' | 'event' | 'unknown';

/** One classified result code. */
export interface Gen3AckCodeInfo {
  readonly outcome: Gen3AckOutcome;
  readonly channel: Gen3AckChannel;
  /** The catalogue's meaning, or `undefined` when the code is undocumented. */
  readonly meaning?: string;
  /** True when the catalogue itself marks the meaning as UNRECONCILED. */
  readonly unresolved?: boolean;
}

/**
 * The FM3 fw13 result-code table (`gen3-protocol-spec.json` `errorCodes`).
 * Codes are 7-bit; a code absent from this table is explicitly unknown.
 */
const GEN3_ACK_DISPATCHER_CODES: Readonly<Record<number, string>> = Object.freeze({
  0: 'request addressed to the broadcast sentinel 0x7F (never dispatched)',
  1: 'XOR checksum mismatch (also chunk-phase checksum in the transfer engine)',
  3: 'wrong model byte (not 0x11 on this build)',
});

const GEN3_ACK_HANDLER_CODES: Readonly<Record<number, string>> = Object.freeze({
  5: 'sub-op declined / eid out of range / pid out of range / slot range',
  6: "PRESET SLOT MAGIC MISMATCH - slot u16 at +2 != 0xAA55 (empty / not a preset); also reused as 'block page has no data' by func 0x1F",
  15: '0x0F: func 0x03 preset/slot index out of range (-1..0x1FF; 0x7F = current)',
  16: '0x10: transfer phase requested with no active session (state == 0)',
  17: '0x11: transfer FRAMING error - declared chunk length != frame length, wrong trailing byte, wrong unpacked byte count',
  19: '0x13: transfer FINAL CHECKSUM mismatch (accumulated XOR or whole-buffer checksum)',
  22: '0x16: cab/IR id out of range (func 0x19 dump expects < 0xA00; restore 0x800..0xA0F)',
});

/** Codes the catalogue records but marks UNRECONCILED (kept explicit). */
const GEN3_ACK_UNRECONCILED_CODES: Readonly<Record<number, string>> = Object.freeze({
  18: "0x12: reported 'incomplete transfer' on 0x5F; U1 8.5 instead shows a silent non-commit - UNRECONCILED",
  21: "0x15: reported 'staging overflow'; not present in the U1 ack census - UNRECONCILED",
});

/** Frames on this channel that are UI events, not failures (`not_errors`). */
const GEN3_ACK_EVENT_CODES: Readonly<Record<number, string>> = Object.freeze({
  27: '0x1B: control event emitted by sub 0x81 / preset restore finalize (UI notify), not an error frame',
  62: '0x3E: front-panel control event emitted when a transfer completes',
});

/** Function-specific codes for func 0x0F (they shadow the generic table). */
const GEN3_ACK_FUNC_0F_CODES: Readonly<Record<number, string>> = Object.freeze({
  4: 'invalid looper sub-command body byte',
  8: 'no looper block present',
});

function has(obj: Readonly<Record<number, string>>, code: number): boolean {
  return Object.prototype.hasOwnProperty.call(obj, code);
}

/**
 * Classify one `(echoedFunc, code)` pair. Function-specific meanings win over
 * the generic dispatcher/handler table, then events, then the handler and
 * dispatcher tables. Code 0 is the acknowledge/no-error code (see the module
 * note on the broadcast sentinel).
 */
export function classifyGen3AckCode(echoedFunc: number, code: number): Gen3AckCodeInfo {
  const fn = echoedFunc & 0x7f;
  const c = code & 0x7f;
  if (fn === 0x0f && has(GEN3_ACK_FUNC_0F_CODES, c)) {
    return { outcome: 'rejected', channel: 'func-0x0F', meaning: GEN3_ACK_FUNC_0F_CODES[c] };
  }
  if (has(GEN3_ACK_EVENT_CODES, c)) {
    return { outcome: 'event', channel: 'event', meaning: GEN3_ACK_EVENT_CODES[c] };
  }
  if (c === 0) {
    return {
      outcome: 'accepted',
      channel: 'ack',
      meaning:
        'accepted / no error (the same code is emitted for a request addressed to the broadcast sentinel 0x7F, ' +
        'which is never dispatched - distinguish by the request you sent)',
    };
  }
  if (has(GEN3_ACK_UNRECONCILED_CODES, c)) {
    return { outcome: 'rejected', channel: 'handler', meaning: GEN3_ACK_UNRECONCILED_CODES[c], unresolved: true };
  }
  if (has(GEN3_ACK_HANDLER_CODES, c)) {
    return { outcome: 'rejected', channel: 'handler', meaning: GEN3_ACK_HANDLER_CODES[c] };
  }
  if (has(GEN3_ACK_DISPATCHER_CODES, c)) {
    return { outcome: 'rejected', channel: 'dispatcher', meaning: GEN3_ACK_DISPATCHER_CODES[c] };
  }
  return { outcome: 'unknown', channel: 'unknown' };
}

/** A decoded `0x64` frame. */
export interface Gen3Ack {
  readonly model: number;
  /** The request function byte the device echoed. */
  readonly echoedFunction: number;
  /** The 7-bit result code. */
  readonly code: number;
  readonly outcome: Gen3AckOutcome;
  readonly channel: Gen3AckChannel;
  readonly meaning?: string;
  /** True when the catalogue marks this code's meaning UNRECONCILED. */
  readonly unresolved: boolean;
}

function hex(n: number): string {
  return `0x${(n & 0xff).toString(16).padStart(2, '0')}`;
}

function reject(what: string, why: string): never {
  throw new Error(`${what}: ${why}`);
}

/**
 * Decode one `0x64` frame. Strict: exactly 10 bytes, Fractal framing, function
 * `0x64`, an expected model byte, 7-bit data bytes and a matching XOR7 checksum.
 *
 * `expectedModel` defaults to the FM3 firmware constant `0x11` — the only model
 * the contract is proven on. Passing another model is outside this evidence
 * (no FM9 / III receipt); it is allowed only so a caller with its own receipt
 * can reuse the parser, and never automatically.
 */
export function parseGen3Ack(
  frame: ArrayLike<number>,
  options: { readonly expectedModel?: number } = {},
  what = 'parseGen3Ack',
): Gen3Ack {
  const expectedModel = options.expectedModel ?? GEN3_ACK_MODEL;
  if (frame.length !== GEN3_ACK_FRAME_BYTES) {
    reject(what, `frame is ${frame.length} bytes; a 0x64 frame is exactly ${GEN3_ACK_FRAME_BYTES}`);
  }
  if (frame[0] !== 0xf0) reject(what, `expected F0, got ${hex(frame[0] ?? 0)}`);
  if ((frame[1] ?? 0) !== 0x00 || (frame[2] ?? 0) !== 0x01 || (frame[3] ?? 0) !== 0x74) {
    reject(what, 'manufacturer id is not 00 01 74');
  }
  const model = frame[4] ?? 0;
  if (model !== expectedModel) {
    reject(what, `model ${hex(model)} != expected ${hex(expectedModel)} (the 0x64 model byte is a firmware constant)`);
  }
  if (frame[5] !== FUNC_ERROR_ACK) reject(what, `function ${hex(frame[5] ?? 0)} != 0x64`);
  if (frame[frame.length - 1] !== 0xf7) reject(what, `expected F7, got ${hex(frame[frame.length - 1] ?? 0)}`);
  for (let i = 1; i < frame.length - 2; i++) {
    const byte = frame[i] ?? 0;
    if (byte > 0x7f) reject(what, `byte ${hex(byte)} at ${i} is not 7-bit`);
  }
  const checksumIndex = frame.length - 2;
  const expectedChecksum = fractalChecksum(Array.from(frame).slice(0, checksumIndex));
  if (((frame[checksumIndex] ?? 0) & 0x7f) !== expectedChecksum) {
    reject(what, `checksum mismatch (expected ${hex(expectedChecksum)}, got ${hex(frame[checksumIndex] ?? 0)})`);
  }

  const echoedFunction = (frame[GEN3_ACK_ECHOED_FUNC_INDEX] ?? 0) & 0x7f;
  const code = (frame[GEN3_ACK_CODE_INDEX] ?? 0) & 0x7f;
  const info = classifyGen3AckCode(echoedFunction, code);
  return {
    model,
    echoedFunction,
    code,
    outcome: info.outcome,
    channel: info.channel,
    ...(info.meaning !== undefined ? { meaning: info.meaning } : {}),
    unresolved: info.unresolved === true,
  };
}

/** True when `frame` parses as a `0x64` frame for `expectedModel` (never throws). */
export function isGen3AckFrame(
  frame: ArrayLike<number>,
  expectedModel: number = GEN3_ACK_MODEL,
): boolean {
  try {
    parseGen3Ack(frame, { expectedModel });
    return true;
  } catch {
    return false;
  }
}
