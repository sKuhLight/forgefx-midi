/**
 * Gen-3 top-level SYSTEM reads — PACKAGE 13.
 *
 * IMPLEMENTED
 *
 *   func:0x47  identity / handshake read
 *              request  F0 00 01 74 <model> 47 <body optional> <cs> F7
 *              reply    F0 00 01 74 <model> 47 50 02 00 10 00 04 10 00 <cs> F7
 *              The handler reads NO request byte and NO RAM: it stores twelve
 *              constant bytes, so every request gets the same 16-byte reply.
 *              The request builder emits the minimal (8-byte, bodyless) legal
 *              form. The parser returns the eight payload septets verbatim and
 *              states `fieldSplit: 'unknown'` — the catalogue explicitly
 *              refuses to name a field split
 *              (`response_grammar.field_split = "UNKNOWN - do not name the
 *              fields"`). The catalogue's three readings (four 14-bit LE pairs,
 *              four 14-bit BE pairs, an unstructured bitmask) are surfaced as
 *              HYPOTHESES with no semantic claim.
 *
 * GATED (see `GEN3_GATED_READS`)
 *
 *   func:0x0F  looper transport / status query — NOT implemented here.
 *              Only the 0x7F query COMMAND BYTE is settled. The status byte's
 *              bit semantics are `Hypothesis` (LOW) in the catalogue, the
 *              0x00..0x05 -> action mapping is inferred, the read direction was
 *              never built by the analysed editor, and the catalogue's own
 *              implementation status for this op is `implemented-but-incorrect`
 *              — "the bitfield parser documents an answer the device does not
 *              send". Shipping a record/play/overdub/once/reverse/half parser
 *              would invent the very contract this campaign must not invent.
 *              The existing III-scoped helpers in
 *              `gen3/axe-fx-iii/setParam.ts` stay where they are (pre-existing,
 *              pinned by their own suite) and are NOT adopted as a Gen-3 read
 *              codec or presented as qualified.
 *
 *              The same table records the four residual func-1 read directions
 *              the coverage report left unbuilt — `0x1D`, `0x25`, `0x3A`,
 *              `0x71` — because NONE of them has a settled payload contract
 *              (three are Blocked/Unresolved; `0x25`'s state is already read by
 *              the settled `0x2C` / func `0x0C` paths). They need evidence, not
 *              another speculative parser. `0x2F` is deliberately absent: it is
 *              byte-identical to the `0x2E` `+0x130` cell array (C-16).
 *
 * SCOPE DISCIPLINE
 *
 *   0x47 evidence is FM3 static/catalogue only: the catalogue's `devices` list
 *   is `["fm3"]`, its hardware facet is `Documented` at LOW confidence ("an
 *   earlier campaign saw a 16-byte reply; no receipt for THIS build") and its
 *   `cross_device` facet is `Blocked/Unresolved`. FM9/III use is UNKNOWN — the
 *   op is not in the gen-3 editor baseline, so absence is not asserted either.
 *   The builder therefore refuses every non-FM3 model instead of guessing.
 *
 * Pure code, browser-safe, transport-independent: builds and parses bytes only.
 */
import { fractalChecksum } from '../../shared/checksum.js';
import { parseGen3Ack } from './ack.js';
import type { Gen3Ack } from './ack.js';
import { assertGen3Model, MODEL_AXE_FX_III, MODEL_FM3, MODEL_FM9 } from './telemetry.js';
import type { Gen3Evidence } from './telemetry.js';

/** Top-level function: identity / handshake reply. */
export const FUNC_IDENTITY = 0x47;
/** Top-level function: looper transport control / status query (gated here). */
export const FUNC_LOOPER = 0x0f;

/** Direction marker on the identity read contract. */
export const GEN3_READ_DIRECTION = 'read' as const;
export type Gen3ReadDirection = typeof GEN3_READ_DIRECTION;

/**
 * The execution class of a pure read. Unlike a write, a read needs no operator
 * authorization — but issuing ANY frame still requires a transport the caller
 * owns. This library never sends.
 */
export const GEN3_READ_DEVICE_EXECUTION = 'read-only' as const;
export type Gen3ReadDeviceExecution = typeof GEN3_READ_DEVICE_EXECUTION;

/** Evidence class this campaign holds for 0x47: the FM3 catalogue/firmware image. */
export type Gen3SystemReadEvidence = 'fm3-static-catalogue';

/** Models the 0x47 builder may address. FM3 only — see the module note. */
export const GEN3_IDENTITY_ALLOWED_MODELS: readonly number[] = Object.freeze([MODEL_FM3]);
/** Models the 0x47 builder refuses because the direction/model is UNKNOWN. */
export const GEN3_IDENTITY_REFUSED_MODELS: readonly number[] = Object.freeze([
  MODEL_AXE_FX_III,
  MODEL_FM9,
]);

/** Request geometry: the minimal legal bodyless frame. */
export const GEN3_IDENTITY_REQUEST_BYTES = 8;
/** Reply geometry: exactly 16 bytes / 8 payload septets. */
export const GEN3_IDENTITY_REPLY_BYTES = 16;
/** Payload septet count of the fixed reply. */
export const GEN3_IDENTITY_PAYLOAD_BYTES = 8;

/**
 * The payload the FM3 fw13 handler stores, byte-for-byte from the catalogue
 * (`response_grammar.payload_constant` = 80 2 0 16 0 4 16 0).
 */
export const GEN3_IDENTITY_FM3_PAYLOAD: readonly number[] = Object.freeze([
  0x50, 0x02, 0x00, 0x10, 0x00, 0x04, 0x10, 0x00,
]);

/** One implemented top-level read, as catalogued, with the evidence statement. */
export interface Gen3SystemReadContract {
  readonly func: number;
  readonly id: string;
  readonly title: string;
  readonly direction: Gen3ReadDirection;
  readonly deviceExecution: Gen3ReadDeviceExecution;
  /** This campaign's strongest evidence: FM3 static/catalogue, no receipt. */
  readonly evidence: Gen3SystemReadEvidence;
  /** The catalogue's response-framing facet. */
  readonly catalogueEvidence: Gen3Evidence;
  /**
   * The catalogue's payload-field-semantics facet. Stays `hypothesis` for 0x47:
   * the field split is explicitly unresolved.
   */
  readonly payloadFieldSemantics: Gen3Evidence;
  readonly crossDevice: Gen3Evidence;
  /** Models this builder may address. */
  readonly allowedModels: readonly number[];
  /** Models this builder refuses (unknown, not asserted absent). */
  readonly refusedModels: readonly number[];
  readonly requestBytes: typeof GEN3_IDENTITY_REQUEST_BYTES;
  readonly replyBytes: typeof GEN3_IDENTITY_REPLY_BYTES;
  readonly sideEffects: readonly string[];
  readonly hazards: readonly string[];
  readonly notes: readonly string[];
}

/** The single top-level system read this package implements. */
export const GEN3_SYSTEM_READ_CONTRACTS: readonly Gen3SystemReadContract[] = Object.freeze([
  Object.freeze({
    func: FUNC_IDENTITY,
    id: 'func:0x47',
    title: 'Identity / handshake reply (fixed 8-byte constant)',
    direction: GEN3_READ_DIRECTION,
    deviceExecution: GEN3_READ_DEVICE_EXECUTION,
    evidence: 'fm3-static-catalogue' as const,
    catalogueEvidence: 'statically-identified' as const,
    payloadFieldSemantics: 'hypothesis' as const,
    crossDevice: 'blocked' as const,
    allowedModels: GEN3_IDENTITY_ALLOWED_MODELS,
    refusedModels: GEN3_IDENTITY_REFUSED_MODELS,
    requestBytes: GEN3_IDENTITY_REQUEST_BYTES,
    replyBytes: GEN3_IDENTITY_REPLY_BYTES,
    sideEffects: Object.freeze([]),
    hazards: Object.freeze([]),
    notes: Object.freeze([
      'the handler reads no request byte and no RAM: the request body is irrelevant and every request gets the same reply',
      'the reply payload is a fixed constant on FM3 fw13; the field split is UNKNOWN and is not named',
      'FM3 static/catalogue evidence only — no receipt for this build; FM9/III use stays UNKNOWN',
    ]),
  }),
]);

/** Resolve the 0x47 contract (or `undefined`). */
export function gen3SystemReadContract(func: number): Gen3SystemReadContract | undefined {
  return GEN3_SYSTEM_READ_CONTRACTS.find((contract) => contract.func === func);
}

function hex(value: number): string {
  return `0x${(value & 0xff).toString(16).padStart(2, '0')}`;
}

/** One complete top-level frame: `F0 00 01 74 <model> <func> <payload> <xor> F7`. */
function buildTopLevelFrame(model: number, func: number, payload: readonly number[], what: string): number[] {
  assertGen3Model(model, what);
  for (let i = 0; i < payload.length; i++) {
    const byte = payload[i] ?? 0;
    if (!Number.isInteger(byte) || byte < 0 || byte > 0x7f) {
      throw new Error(`${what}: payload byte ${i} (${hex(byte)}) is not a 7-bit SysEx data byte`);
    }
  }
  const body = [0xf0, 0x00, 0x01, 0x74, model, func, ...payload];
  return [...body, fractalChecksum(body), 0xf7];
}

/**
 * Build the `func 0x47` identity request for the FM3.
 *
 * The catalogue permits any body (`request_total_bytes >= 8`) but the handler
 * reads none of it, so this builder emits the minimal legal frame:
 *
 *     F0 00 01 74 11 47 <xor> F7        (8 bytes)
 *
 * Refuses every non-FM3 model: the catalogue's `devices` list is FM3 only and
 * `cross_device` is Blocked/Unresolved, so III/FM9 use is unknown, not proven.
 */
export function buildIdentityRequest(model: number): number[] {
  const what = 'buildIdentityRequest';
  assertGen3Model(model, what);
  if (!GEN3_IDENTITY_ALLOWED_MODELS.includes(model)) {
    throw new Error(
      `${what}: model ${hex(model)} is not qualified for func 0x47 — the catalogue lists FM3 only and ` +
        'its cross-device facet is Blocked/Unresolved; FM9/III use is UNKNOWN (the op is not in the ' +
        'editor baseline), so it is refused rather than guessed',
    );
  }
  return buildTopLevelFrame(model, FUNC_IDENTITY, [], what);
}

/**
 * Numeric readings the catalogue lists as HYPOTHESES for the 8-byte payload.
 * None of these is a field semantic; the catalogue chooses none of them.
 */
export interface Gen3IdentityHypotheses {
  /** Four 14-bit LSB-first pairs (`0x150, 0x800, 0x200, 0x10` for the FM3 constant). */
  readonly le14Pairs: readonly number[];
  /** Four 14-bit MSB-first pairs (`10242, 16, 4, 2048` for the FM3 constant). */
  readonly be14Pairs: readonly number[];
  /** The payload as an unstructured bitmask — no bit assignment is claimed. */
  readonly bitmask: readonly number[];
}

/** A decoded `func 0x47` reply. */
export interface Gen3IdentityReply {
  readonly model: number;
  /** The 8 payload septets exactly as received, in wire order. */
  readonly payload: readonly number[];
  /** True when the payload equals the FM3 fw13 constant. */
  readonly matchesFm3Constant: boolean;
  /** Always `'unknown'`: the catalogue refuses to name the field split. */
  readonly fieldSplit: 'unknown';
  /** The catalogue's three readings, labelled as hypotheses only. */
  readonly hypotheses: Gen3IdentityHypotheses;
  /** Always 16 for a well-formed reply. */
  readonly length: typeof GEN3_IDENTITY_REPLY_BYTES;
}

/** Optional correlation constraints for {@link parseIdentityReply}. */
export interface Gen3IdentityMatch {
  /** Require this model byte. */
  readonly model?: number;
  /** Require an exact payload (e.g. the FM3 constant). */
  readonly payload?: readonly number[];
}

/**
 * Decode one `func 0x47` identity reply (exactly 16 bytes).
 *
 * Strict: framing, manufacturer id, registered model, function byte, 7-bit data,
 * XOR7 checksum and the fixed length. A payload that differs from the FM3
 * constant is ACCEPTED and reported via `matchesFm3Constant: false` — the
 * catalogue's open question is whether the constant is a descriptor that can
 * differ per firmware/model, so the parser must not bury that.
 */
export function parseIdentityReply(
  frame: ArrayLike<number>,
  match: Gen3IdentityMatch = {},
  what = 'parseIdentityReply',
): Gen3IdentityReply {
  if (frame.length !== GEN3_IDENTITY_REPLY_BYTES) {
    throw new Error(
      `${what}: frame is ${frame.length} bytes; a func 0x47 reply is exactly ${GEN3_IDENTITY_REPLY_BYTES}`,
    );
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
  if (frame[5] !== FUNC_IDENTITY) {
    throw new Error(`${what}: function ${hex(frame[5] ?? 0)} != ${hex(FUNC_IDENTITY)}`);
  }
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

  const payload: number[] = [];
  for (let i = 6; i < checksumIndex; i++) payload.push(frame[i] ?? 0);
  if (payload.length !== GEN3_IDENTITY_PAYLOAD_BYTES) {
    throw new Error(
      `${what}: payload is ${payload.length} bytes; a func 0x47 reply carries ${GEN3_IDENTITY_PAYLOAD_BYTES}`,
    );
  }
  if (match.payload !== undefined && payload.join(',') !== Array.from(match.payload).join(',')) {
    throw new Error(`${what}: payload ${payload.map(hex).join(' ')} != expected ${Array.from(match.payload).map(hex).join(' ')}`);
  }

  return {
    model,
    payload,
    matchesFm3Constant: payload.join(',') === GEN3_IDENTITY_FM3_PAYLOAD.join(','),
    fieldSplit: 'unknown',
    hypotheses: {
      le14Pairs: Object.freeze([
        (payload[0] ?? 0) | ((payload[1] ?? 0) << 7),
        (payload[2] ?? 0) | ((payload[3] ?? 0) << 7),
        (payload[4] ?? 0) | ((payload[5] ?? 0) << 7),
        (payload[6] ?? 0) | ((payload[7] ?? 0) << 7),
      ]),
      be14Pairs: Object.freeze([
        ((payload[0] ?? 0) << 7) | (payload[1] ?? 0),
        ((payload[2] ?? 0) << 7) | (payload[3] ?? 0),
        ((payload[4] ?? 0) << 7) | (payload[5] ?? 0),
        ((payload[6] ?? 0) << 7) | (payload[7] ?? 0),
      ]),
      bitmask: Object.freeze([...payload]),
    },
    length: GEN3_IDENTITY_REPLY_BYTES,
  };
}

/** True when `frame` parses as a func 0x47 reply satisfying `match` (never throws). */
export function isIdentityReply(frame: ArrayLike<number>, match: Gen3IdentityMatch = {}): boolean {
  try {
    parseIdentityReply(frame, match);
    return true;
  } catch {
    return false;
  }
}

/** Options for the `0x64` channel, mirroring the package-10 write acks. */
export interface Gen3SystemReadAckOptions {
  /**
   * The model byte the ack frame carries. Defaults to the FM3 firmware
   * constant 0x11 — the only model the channel is proven on. Do NOT pass the
   * request model here: the ack model is not the addressed model.
   */
  readonly expectedAckModel?: number;
}

/**
 * Decode the `0x64` acknowledgement for a `func 0x47` request. The echoed
 * function byte MUST be 0x47; any other function is rejected.
 */
export function parseIdentityAck(
  frame: ArrayLike<number>,
  options: Gen3SystemReadAckOptions = {},
  what = 'parseIdentityAck',
): Gen3Ack {
  const ack = parseGen3Ack(
    frame,
    options.expectedAckModel !== undefined ? { expectedModel: options.expectedAckModel } : {},
    what,
  );
  if (ack.echoedFunction !== FUNC_IDENTITY) {
    throw new Error(
      `${what}: the 0x64 frame echoes function ${hex(ack.echoedFunction)}, not the func 0x47 read`,
    );
  }
  return ack;
}

/** An identity acknowledgement from either catalogue channel. */
export type Gen3IdentityAcknowledgement =
  | { readonly channel: 'func-reply'; readonly accepted: boolean; readonly reply: Gen3IdentityReply }
  | { readonly channel: 'func-0x64'; readonly accepted: boolean; readonly ack: Gen3Ack };

/**
 * Decode whichever frame the device sent for `func 0x47`: the fixed 16-byte
 * reply or the `0x64` error channel. The catalogue lists dispatcher codes
 * 0/1/3/5 for this function, so a `0x64` rejection is a real outcome.
 */
export function parseIdentityAcknowledgement(
  frame: ArrayLike<number>,
  match: Gen3IdentityMatch & Gen3SystemReadAckOptions = {},
  what = 'parseIdentityAcknowledgement',
): Gen3IdentityAcknowledgement {
  if (frame.length > 5 && frame[0] === 0xf0 && frame[5] === 0x64) {
    const ack = parseIdentityAck(
      frame,
      match.expectedAckModel !== undefined ? { expectedAckModel: match.expectedAckModel } : {},
      what,
    );
    return { channel: 'func-0x64', accepted: ack.outcome === 'accepted', ack };
  }
  const reply = parseIdentityReply(frame, match, what);
  return { channel: 'func-reply', accepted: true, reply };
}

// ── Gated reads ────────────────────────────────────────────────────────────

/** One read this campaign deliberately does NOT implement, with the reason. */
export interface Gen3GatedRead {
  readonly id: string;
  readonly func: number;
  readonly subOp: number | null;
  readonly title: string;
  /** Why no builder/parser is shipped here. */
  readonly reason: string;
  /** The catalogue's own implementation status for the op. */
  readonly catalogueStatus: string;
  /** The questions that must be answered before a parser is defensible. */
  readonly openQuestions: readonly string[];
}

/**
 * Reads that stay GATED. None of these has a builder or parser in the gen-3
 * common layer; listing them keeps "not implemented" auditable instead of
 * silently absent.
 */
export const GEN3_GATED_READS: readonly Gen3GatedRead[] = Object.freeze([
  Object.freeze({
    id: 'func:0x0F',
    func: FUNC_LOOPER,
    subOp: null,
    title: 'Looper transport control / status query (0x7F query form)',
    reason:
      'no settled read contract: only the 0x7F query COMMAND BYTE is proven; the reply status byte is ' +
      '6 bits whose exact bit order and meanings are Hypothesis (LOW), and the 0x00..0x05 -> ' +
      'record/play/overdub/once/reverse/half-speed mapping is inferred. The catalogue records the op as ' +
      'implemented-but-incorrect: "the bitfield parser documents an answer the device does not send". ' +
      'The read direction was never built by the analysed editor and the device may not answer (D-05 ' +
      'family). A record/play/overdub/once/reverse/half parser would therefore invent the contract.',
    catalogueStatus: 'implemented-but-incorrect',
    openQuestions: Object.freeze([
      'exact status bit semantics (which bit means record / play / overdub / once / reverse / half-speed)',
      'the 0x00..0x05 -> transport action mapping',
      'whether an FM3 answers the 0x7F query at all (never captured)',
    ]),
  }),
  Object.freeze({
    id: 'func:0x01/sub:0x1D',
    func: 0x01,
    subOp: 0x1d,
    title: 'Boolean query, bit 0 stored per grid cell (firmware-only, forwarded)',
    reason:
      'payload semantics are Blocked/Unresolved: the catalogue types the value word as "flags; the ' +
      'firmware UI consumes bit 0" and its only open question is "meaning of bit 0" (enabled? visible? ' +
      'modulated?). A boolean codec would have to name that bit.',
    catalogueStatus: 'partial',
    openQuestions: Object.freeze(['the meaning of bit 0']),
  }),
  Object.freeze({
    id: 'func:0x01/sub:0x25',
    func: 0x01,
    subOp: 0x25,
    title: 'GET current scene index (func-1 inverse read)',
    reason:
      'not settled to this campaign bar AND redundant: the reply value is typed "u32 at grid struct ' +
      '+0x08" but its payload-field evidence is Hypothesis, while the same state already has a settled ' +
      'read — func-1 sub 0x2C (current scene index + name, implemented) and the external func 0x0C GET. ' +
      'A second codec would add an unqualified path to the same word, not coverage.',
    catalogueStatus: 'partial',
    openQuestions: Object.freeze([
      'payload-field semantics beyond the catalogue Hypothesis (a differential against 0x2C would settle it)',
    ]),
  }),
  Object.freeze({
    id: 'func:0x01/sub:0x3A',
    func: 0x01,
    subOp: 0x3a,
    title: 'Handle fallback id (used only when 0x39 returns 0; forwarded read)',
    reason:
      'payload semantics and hardware validation are both Blocked/Unresolved: the value is a "fallback ' +
      'object id" whose referent and bit layout are not established. It is a fallback for the 0x39 handle ' +
      'read (0x39 is implemented; its referent is still M-08).',
    catalogueStatus: 'partial',
    openQuestions: Object.freeze(['what the fallback object id refers to', 'when 0x39 actually returns 0']),
  }),
  Object.freeze({
    id: 'func:0x01/sub:0x71',
    func: 0x01,
    subOp: 0x71,
    title: 'Read the shared scratch word 0xC56C6C20',
    reason:
      'payload semantics are Blocked/Unresolved: the value is an opaque u32 shared with the front-panel ' +
      'UI (the package-10 write side deliberately keeps it opaque too). Reading it would return a word ' +
      'whose meaning is not decoded; no range or semantic claim is possible.',
    catalogueStatus: 'partial',
    openQuestions: Object.freeze(['the meaning of the scratch word (shared with the front panel)']),
  }),
]);

/** Resolve a gated read by canonical id, or `undefined`. */
export function gen3GatedRead(id: string): Gen3GatedRead | undefined {
  return GEN3_GATED_READS.find((entry) => entry.id === id);
}

/** True when a read is deliberately gated (never implemented) here. */
export function isGen3ReadGated(id: string): boolean {
  return gen3GatedRead(id) !== undefined;
}
