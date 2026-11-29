/**
 * HW-validated gen-3 telemetry read codecs (typed request builder + strict
 * response parser per operation), built on the canonical shared func-1
 * container (`./container.ts`).
 *
 * Catalogue operations covered (canonical spec v2.0.0, all
 * `Physical-device-validated` on FM3 firmware 13.0, 2026-11-28):
 *
 *   func:0x01/sub:0x20  per-block grid INPUT level   — 2 x f32 LE (L, R), linear
 *   func:0x01/sub:0x21  per-block grid OUTPUT level  — 2 x f32 LE (L, R), linear
 *   func:0x01/sub:0x4C  connector meter (Home mesh)  — one f32 LE in the value field
 *   func:0x01/sub:0x4D  control-input ADC            — 4 x u16 LE raw (0..1023)
 *   func:0x01/sub:0x9B  CPU-limit-muted flag         — sub encoded `1B 01`, u32 value
 *   func:0x01/sub:0x79  block-instance flag byte     — one u8 in the value field
 *
 * Evidence receipts (read-only input, quoted in the tests):
 *   worker-t-direct/results/direct-b-20261128-125608.json     (0x20/0x21 eid 58)
 *   worker-t-direct/results/direct-b-20261128-125624.json     (0x20/0x21 eid 62)
 *   worker-t-direct/results/connector-meters-4c-20261128-125556.json (0x4C)
 *   worker-t-direct/results/DIRECT-VALIDATION-20261128.md     (0x4D, 0x9B, 0x79)
 *
 * DEVICE PROFILE DISCIPLINE — nothing here defaults to FM3, and nothing claims
 * cross-device support:
 *   - every builder REQUIRES an explicit model byte;
 *   - the model must be a registered gen-3 model (`shared/identify` DEVICE_MODELS);
 *   - `isGen3TelemetryVerified(model, subOp)` reports whether THIS op was
 *     hardware-validated on THAT model. Only FM3 (0x11) is today. The catalogue
 *     records `cross_device = Blocked/Unresolved` for all six ops (M-27: never
 *     read on FM9 or III), so a client that polls an FM9/III through these
 *     builders is knowingly outside the evidence and must check the gate.
 *
 * GATED — deliberately NOT exposed: `0xA0` (U-14: an unexplained constant
 * probe), the whole forwarded-generic namespace, and the rejected `0x16`
 * SET_CHANNEL stub (C-03: use func 0x0B SET). See `GEN3_GATED_SUBOPS`; none of
 * them has a production builder here.
 *
 * `0x9F` IS NO LONGER GATED. U2 round 2 proved the sub-op has exactly one
 * handler on FM3 fw13.00-beta-3 — the preset-header read (`0x130` payload); the
 * "0x220 cab record" alternative cannot be served by the build. The preset
 * header therefore lives in `./presetHeader.ts`. The namespace machinery below
 * is kept (a wire number alone is still not an operation identity), but no gate
 * entry uses the preset-header namespace any more.
 *
 * The request-dependent typed-block accessors (`0x02`-`0x07`, `0x18`, `0x83`,
 * and `0x80`) were gated here until U2 round 2 decoded their ARM-local paths;
 * they now live in `./blockReads.ts` and are no longer on the gated list. Only
 * their forwarded fallback (an unoccupied block) remains unresolved.
 *
 * NAMESPACE SPLIT — the gate is keyed by (sub-op, namespace), not by the number
 * alone. The FM3 cache walk still emits `0x9F` as its cab-bank sub
 * (`cache/gen3WalkModel.ts`, stride 0x220); per U2 that emission is answered as
 * a preset-header read on fw13.00-beta-3, so the walk profile now carries an
 * explicit semantic status instead of a gate exemption. Use
 * {@link isGen3SubOpGated} before refusing a request.
 *
 * Pure code, browser-safe, transport-independent: no I/O, no scheduling.
 */
import { DEVICE_MODELS } from '../../shared/identify.js';
import { buildFunc1Request, encodeSubOp14, parseFunc1Reply } from './container.js';
import type { Func1Reply } from './container.js';
import { assertGridTopologyModel } from './statusRecord.js';
import { canonicalOperationKey } from '../../core/protocol/registry/operationKeys.js';

/** Evidence classes used by the canonical spec (`evidenceModel`). */
export type Gen3Evidence =
  | 'physical-device-validated'
  | 'offline-validated'
  | 'statically-identified'
  | 'documented'
  | 'hypothesis'
  | 'blocked';

/** One telemetry read operation, as catalogued. */
export interface Gen3TelemetryOp {
  /** Logical func-1 sub-op. */
  readonly subOp: number;
  /** Canonical spec id. */
  readonly id: string;
  /** Catalogue title, shortened. */
  readonly title: string;
  /** Required reply length in bytes for a well-formed reply. */
  readonly replyBytes: number;
  /** Declared payload byte count of a well-formed reply. */
  readonly payloadBytes: number;
  /** Request/response framing + payload semantics on the validated model(s). */
  readonly evidence: Gen3Evidence;
  /** Model bytes on which this op is physical-device-validated. */
  readonly validatedModels: readonly number[];
  /** Cross-device evidence (the catalogue's independent facet). */
  readonly crossDevice: Gen3Evidence;
  /** Payload-field semantics evidence — independent from the framing facet. */
  readonly payloadSemantics: Gen3Evidence;
}

/** Axe-Fx III model byte. */
export const MODEL_AXE_FX_III = 0x10;
/** FM3 model byte — the telemetry reference unit. */
export const MODEL_FM3 = 0x11;
/** FM9 model byte. */
export const MODEL_FM9 = 0x12;
/** VP4 model byte (gen-3 codec family member). */
export const MODEL_VP4 = 0x14;

/**
 * The six catalogued telemetry reads this module implements. `validatedModels`
 * is the ONLY thing that makes an op "verified" for a given unit.
 */
export const GEN3_TELEMETRY_OPS: readonly Gen3TelemetryOp[] = Object.freeze([
  Object.freeze({
    subOp: 0x20,
    id: 'func:0x01/sub:0x20',
    title: 'Per-block grid INPUT level (L, R)',
    replyBytes: 33,
    payloadBytes: 8,
    evidence: 'physical-device-validated',
    validatedModels: Object.freeze([MODEL_FM3]),
    crossDevice: 'blocked',
    payloadSemantics: 'physical-device-validated',
  }),
  Object.freeze({
    subOp: 0x21,
    id: 'func:0x01/sub:0x21',
    title: 'Per-block grid OUTPUT level (L, R)',
    replyBytes: 33,
    payloadBytes: 8,
    evidence: 'physical-device-validated',
    validatedModels: Object.freeze([MODEL_FM3]),
    crossDevice: 'blocked',
    payloadSemantics: 'physical-device-validated',
  }),
  Object.freeze({
    subOp: 0x4c,
    id: 'func:0x01/sub:0x4C',
    title: 'Connector meter (one f32 in the value field)',
    replyBytes: 23,
    payloadBytes: 0,
    evidence: 'physical-device-validated',
    validatedModels: Object.freeze([MODEL_FM3]),
    crossDevice: 'blocked',
    payloadSemantics: 'physical-device-validated',
  }),
  Object.freeze({
    subOp: 0x4d,
    id: 'func:0x01/sub:0x4D',
    title: 'Control-input ADC samples (4 x u16)',
    replyBytes: 33,
    payloadBytes: 8,
    evidence: 'physical-device-validated',
    validatedModels: Object.freeze([MODEL_FM3]),
    crossDevice: 'blocked',
    payloadSemantics: 'physical-device-validated',
  }),
  Object.freeze({
    subOp: 0x9b,
    id: 'func:0x01/sub:0x9B',
    title: 'CPU-limit-muted flag (wire 1B 01)',
    replyBytes: 23,
    payloadBytes: 0,
    evidence: 'physical-device-validated',
    validatedModels: Object.freeze([MODEL_FM3]),
    crossDevice: 'blocked',
    payloadSemantics: 'physical-device-validated',
  }),
  Object.freeze({
    subOp: 0x79,
    id: 'func:0x01/sub:0x79',
    title: 'Block-instance flag byte (meaning unresolved)',
    replyBytes: 23,
    payloadBytes: 0,
    evidence: 'physical-device-validated',
    validatedModels: Object.freeze([MODEL_FM3]),
    crossDevice: 'blocked',
    // C-24: the read is validated, the byte's MEANING is not.
    payloadSemantics: 'blocked',
  }),
]);

/** The qualified fn-1 sub-plane key for a logical sub-op (`sub:0x01/0x20`). */
function subOpKey(subOp: number): string {
  return canonicalOperationKey('func1_sub', 0x01, subOp);
}

/** C8 lookup index: qualified key -> telemetry op (never a bare number). */
const GEN3_TELEMETRY_OPS_BY_KEY: ReadonlyMap<string, Gen3TelemetryOp> = new Map(
  GEN3_TELEMETRY_OPS.map((op) => [subOpKey(op.subOp), op]),
);

/**
 * The catalogued telemetry op for a logical sub-op, if it is one of the six.
 *
 * C8: the lookup is keyed `sub:0x01/<sub>` — the fn-1 monitor/telemetry plane —
 * so `0x19` here can never resolve the top-level `0x19` cab/IR dump.
 */
export function gen3TelemetryOp(subOp: number): Gen3TelemetryOp | undefined {
  return GEN3_TELEMETRY_OPS_BY_KEY.get(subOpKey(subOp));
}

function requireTelemetryOp(subOp: number, what: string): Gen3TelemetryOp {
  const op = gen3TelemetryOp(subOp);
  if (!op) throw new Error(`${what}: sub-op 0x${subOp.toString(16)} is not a catalogued telemetry read`);
  return op;
}

/** A gen-3 model's telemetry capability view. */
export interface Gen3TelemetryProfile {
  readonly model: number;
  readonly name: string;
  /** Sub-ops hardware-validated on this model (empty when none were read). */
  readonly validatedSubOps: readonly number[];
}

/**
 * The telemetry profile of a registered gen-3 model byte, or `undefined` for
 * anything else. Built from the shared device registry + each op's
 * `validatedModels`, so adding a model's evidence is a one-line data change.
 */
export function gen3TelemetryProfile(model: number): Gen3TelemetryProfile | undefined {
  const device = DEVICE_MODELS[model];
  if (!device || device.gen !== 3) return undefined;
  return {
    model,
    name: device.name,
    validatedSubOps: GEN3_TELEMETRY_OPS.filter((op) => op.validatedModels.includes(model)).map((op) => op.subOp),
  };
}

function requireGen3Model(model: number, what: string): Gen3TelemetryProfile {
  const profile = gen3TelemetryProfile(model);
  if (!profile) {
    throw new Error(`${what}: model byte ${model} is not a registered gen-3 model (0x10 / 0x11 / 0x12 / 0x14)`);
  }
  return profile;
}

/**
 * Validate that `model` is a registered gen-3 model byte and return its
 * profile. Shared by the gen-3 read codecs so the model gate has ONE
 * implementation; deliberately no default — never guess a device.
 */
export function assertGen3Model(model: number, what: string): Gen3TelemetryProfile {
  return requireGen3Model(model, what);
}

/**
 * True when `subOp` was hardware-validated on `model` itself. Callers polling
 * any other unit must surface the reduced evidence; the wire shape is the same
 * but the catalogue records cross-device as Blocked (M-27).
 */
export function isGen3TelemetryVerified(model: number, subOp: number): boolean {
  const profile = gen3TelemetryProfile(model);
  return profile !== undefined && profile.validatedSubOps.includes(subOp);
}

/**
 * Ops that are known but deliberately NOT implemented here, with the reason.
 * Includes the one gated WRITE that shares this list: func-1 sub 0x16
 * (SET_CHANNEL) is a constant status-5 stub on FM3 fw13 — the supported
 * channel write is func 0x0B SET (`buildSetChannel`).
 *
 * A gate is keyed by sub-op number AND namespace: the same 14-bit number can
 * resolve to two different handlers depending on what the request means.
 */

/**
 * Request context in which a func-1 sub-op number is interpreted. The wire
 * number alone is not an operation identity (canonical spec `namespaces` +
 * conflict C-01/C-14: top-level 0x1F, sub 0x1F `1F 00` and sub 0x9F `1F 01`
 * are three different things).
 */
export type Gen3SubOpNamespace =
  /** Unqualified func-1 read/write: the catalogue's generic interpretation. */
  | 'func1-generic'
  /** `0x9F` read as a preset header (slot -> 0x130-byte record; U2-resolved). */
  | 'func1-preset-header'
  /** `0x9F`/`0x68`/`0xA4` read as a cab/IR bank record by the cache walk. */
  | 'cab-bank-record-walk';

/** The unqualified func-1 namespace (the default for every gate lookup). */
export const GEN3_NAMESPACE_GENERIC: Gen3SubOpNamespace = 'func1-generic';
/** The `0x9F` preset-header reading (U2 resolved C-01; implemented, not gated). */
export const GEN3_NAMESPACE_PRESET_HEADER: Gen3SubOpNamespace = 'func1-preset-header';
/** The cab/IR bank record walk context (FM3 `0x9F`, III `0x68`, FM9 `0xA4`). */
export const GEN3_NAMESPACE_CAB_BANK_WALK: Gen3SubOpNamespace = 'cab-bank-record-walk';

/** One gate entry: a sub-op that is unexposed in `namespace`. */
export interface Gen3GatedSubOp {
  readonly subOp: number;
  readonly id: string;
  readonly reason: string;
  /** The namespace the gate applies to (default lookup: `func1-generic`). */
  readonly namespace: Gen3SubOpNamespace;
  /**
   * Contexts explicitly carved OUT of the gate because they denote a different,
   * legitimate operation. Kept as a general mechanism: a future gate may exempt
   * a context instead of banning a number outright.
   */
  readonly exemptContexts?: readonly Gen3SubOpNamespace[];
}

/**
 * The gated list: known ops with no builder in this module, and why.
 */
export const GEN3_GATED_SUBOPS: readonly Gen3GatedSubOp[] = Object.freeze([
  Object.freeze({
    subOp: 0xa0,
    id: 'func:0x01/sub:0xA0',
    reason: 'U-14 — a constant 0.85f fingerprint probe; purpose unknown, no consumer',
    namespace: GEN3_NAMESPACE_GENERIC,
  }),
  Object.freeze({
    subOp: 0x16,
    id: 'func:0x01/sub:0x16',
    reason:
      'C-03 / D-06 — FW13S resolves sub 0x16 to a constant status-5 stub (no receipt of a successful ' +
      'channel change on any build, M-17); the supported channel write is func 0x0B SET (`buildSetChannel`)',
    namespace: GEN3_NAMESPACE_GENERIC,
  }),
  // The request-dependent typed-block accessors (0x02-0x07, 0x18, 0x83) are
  // NOT gated any more: U2 round 2 decoded their ARM-local paths exactly, and
  // `./blockReads.ts` now builds and parses them. Only the forwarded fallback
  // (unoccupied block) stays unresolved; it is refused by the local reply
  // geometry, not by a gate.
  Object.freeze({
    subOp: 0xff,
    id: 'func:0x01/sub:forwarded-generic',
    reason: 'forwarded DSP namespace — 8 of 14 resolved subs are writes, never exposed as a read',
    namespace: GEN3_NAMESPACE_GENERIC,
  }),
]);

/** Qualified gate identity: the fn-1 sub-op plane key (context is an exemption axis, not the key). */
function gateKey(subOp: number): string {
  return subOpKey(subOp);
}

/** C8 lookup index for gates: `sub:0x01/0xA0` -> gate (never a bare number). */
const GEN3_GATED_SUBOPS_BY_KEY: ReadonlyMap<string, Gen3GatedSubOp> = new Map(
  GEN3_GATED_SUBOPS.map((entry) => [gateKey(entry.subOp), entry]),
);

/**
 * The gate entry for `subOp` in `context` (`func1-generic` by default), or
 * `undefined` when the op is not gated there. An op exempted in `context` is
 * reported as not gated IN THAT CONTEXT — it may still be gated elsewhere.
 *
 * C8: the lookup index is the qualified `sub:0x01/<sub>` key plus the context,
 * never the bare sub-op number.
 */
export function gen3GatedSubOp(
  subOp: number,
  context: Gen3SubOpNamespace = GEN3_NAMESPACE_GENERIC,
): Gen3GatedSubOp | undefined {
  const gate = GEN3_GATED_SUBOPS_BY_KEY.get(gateKey(subOp));
  if (!gate) return undefined;
  return (gate.exemptContexts ?? []).includes(context) ? undefined : gate;
}

/** True when `subOp` is deliberately unexposed in `context` (see {@link gen3GatedSubOp}). */
export function isGen3SubOpGated(subOp: number, context: Gen3SubOpNamespace = GEN3_NAMESPACE_GENERIC): boolean {
  return gen3GatedSubOp(subOp, context) !== undefined;
}

/**
 * Field-2 / field-3 padding. The spec marks these unused/ignored on several
 * telemetry ops; passing the captured padding reproduces a hardware receipt
 * byte-for-byte, and the defaults (0) are the spec's documented shape.
 */
export interface Gen3TelemetryFieldLayout {
  readonly effectId?: number;
  readonly paramId?: number;
}

function buildRead(subOp: number, model: number, fields: Gen3TelemetryFieldLayout, what: string): number[] {
  requireGen3Model(model, what);
  requireTelemetryOp(subOp, what);
  return buildFunc1Request({
    model,
    subOp,
    effectId: fields.effectId ?? 0,
    paramId: fields.paramId ?? 0,
    value: 0,
    tail: 0,
  });
}

// ── 0x20 / 0x21 — per-block grid INPUT / OUTPUT levels ─────────────────
//
// Request is keyed by effectId ONLY (paramId must be 0); the reply declares
// 8 payload bytes carrying two IEEE-754 float32 LE values: LEFT then RIGHT,
// linear amplitude with 1.0 = 0 dB. L and R are INDEPENDENT (21 of 42 live
// replies differ); a bit-identical pair is a legitimate mono or silent block,
// never a decode failure. Silence is exactly 0x00000000 — there is no
// "-0.44 sentinel" (C-09). Meter ballistics (peak vs RMS, window) are NOT
// decoded anywhere in this corpus; do not claim either.

/** func-1 sub-op: per-block grid INPUT level. */
export const SUB_GRID_INPUT_LEVEL = 0x20;
/** func-1 sub-op: per-block grid OUTPUT level. */
export const SUB_GRID_OUTPUT_LEVEL = 0x21;

/** Build the grid INPUT level read for one block (`paramId` fixed to 0).
 *
 * C6 emit-side gate: a linear-topology model (VP4 0x14, AM4 0x15) has no grid
 * blocks, so the poll builder refuses via {@link assertGridTopologyModel}
 * ({@link NoGridTopologyError}) — the same registry fact the status-record
 * parser and the device writer enforce. */
export function buildGridInputLevelPoll(effectId: number, model: number): number[] {
  assertGridTopologyModel(model, 'buildGridInputLevelPoll');
  return buildRead(SUB_GRID_INPUT_LEVEL, model, { effectId, paramId: 0 }, 'buildGridInputLevelPoll');
}

/** Build the grid OUTPUT level read for one block (`paramId` fixed to 0).
 *
 * C6 emit-side gate: see {@link buildGridInputLevelPoll} — a linear device has
 * no grid block to meter. */
export function buildGridOutputLevelPoll(effectId: number, model: number): number[] {
  assertGridTopologyModel(model, 'buildGridOutputLevelPoll');
  return buildRead(SUB_GRID_OUTPUT_LEVEL, model, { effectId, paramId: 0 }, 'buildGridOutputLevelPoll');
}

/** Decoded grid level pair. */
export interface Gen3GridLevel {
  /** 0x20 = input, 0x21 = output. */
  readonly direction: 'input' | 'output';
  /** The block the reply echoes. */
  readonly effectId: number;
  /** Left channel, linear amplitude (1.0 = 0 dB). */
  readonly left: number;
  /** Right channel, linear amplitude (1.0 = 0 dB). */
  readonly right: number;
  /** Left channel in dB (`20*log10`, unclamped; `-Infinity` at exact silence). */
  readonly leftDb: number;
  /** Right channel in dB (`20*log10`, unclamped; `-Infinity` at exact silence). */
  readonly rightDb: number;
}

function gridLevelError(reply: Func1Reply): string | null {
  if (reply.subOp !== SUB_GRID_INPUT_LEVEL && reply.subOp !== SUB_GRID_OUTPUT_LEVEL) {
    return `sub-op 0x${reply.subOp.toString(16)} is not 0x20/0x21`;
  }
  if (reply.status !== 0) return `validity word ${reply.status} carries no level`;
  if (reply.payloadLength !== 8) return `declared payload ${reply.payloadLength} != 8`;
  return null;
}

/** True when `frame` is a well-formed 0x20/0x21 level reply. */
export function isGridLevelResponse(frame: ArrayLike<number>): boolean {
  try {
    return gridLevelError(parseFunc1Reply(frame)) === null;
  } catch {
    return false;
  }
}

/**
 * Decode a grid INPUT/OUTPUT level reply. Throws on a malformed frame, a
 * non-zero validity word, a declared payload other than 8 bytes, or an
 * effectId that does not match `effectId` when given.
 */
export function parseGridLevels(frame: ArrayLike<number>, effectId?: number): Gen3GridLevel {
  const match = effectId === undefined ? {} : { effectId };
  const reply = parseFunc1Reply(frame, match, 'parseGridLevels');
  const error = gridLevelError(reply);
  if (error !== null) throw new Error(`parseGridLevels: ${error}`);
  const view = new DataView(reply.payloadBytes.buffer, reply.payloadBytes.byteOffset, 8);
  const left = view.getFloat32(0, true);
  const right = view.getFloat32(4, true);
  return {
    direction: reply.subOp === SUB_GRID_INPUT_LEVEL ? 'input' : 'output',
    effectId: reply.effectId,
    left,
    right,
    leftDb: linearToDb(left),
    rightDb: linearToDb(right),
  };
}

// ── 0x4C — connector meters ────────────────────────────────────────────
//
// Request: effectId MUST be 0 and the meter INDEX rides field 3. The reply is
// 23 bytes with no payload and ONE IEEE-754 float32 LE inside the 5-septet
// value field. dB mapping is consumer-side and documented by the catalogue:
//   dB  = clamp(20*log10(max(x, 1e-5)), -80, 0)
//   bar = (dB + 80) / 80
// This is the Home → Meters map, NOT the 3 dB log2 grid map.

/** func-1 sub-op: connector meter. */
export const SUB_CONNECTOR_METER = 0x4c;
/** dB floor of the connector-meter display map. */
export const CONNECTOR_METER_FLOOR_DB = -80;
/** dB ceiling of the connector-meter display map. */
export const CONNECTOR_METER_CEIL_DB = 0;
/** Linear value below which the display map is at its floor. */
export const CONNECTOR_METER_LINEAR_FLOOR = 1e-5;

/**
 * The connector-meter slots the FM3 services: 0x00..0x07 plus 0x10..0x17.
 * 0x08..0x0F alias 0x10..0x17 inside the firmware, and 0x18+ overlap that
 * window through the `(idx-0x16)>>1` quirk — this codec rejects everything
 * outside the table. 15 of these 16 slots were read on hardware in the
 * 2026-11-28 run (0x01 was not swept and therefore has no validated name).
 */
export const GEN3_CONNECTOR_METER_INDICES: readonly number[] = Object.freeze([
  0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07,
  0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17,
]);

/**
 * Connector names as read on FM3 fw 13.0 (`connector-meters-4c-20261128-125556.json`).
 * Only indices that were actually read are named; 0x01 was not swept and stays
 * unnamed on purpose. FM3-scoped device data, never a cross-device claim.
 */
export const GEN3_CONNECTOR_METER_NAMES_FM3: Readonly<Record<number, string>> = Object.freeze({
  0x00: 'ANALOG IN INST',
  0x02: 'ANALOG IN 2L',
  0x03: 'ANALOG IN 2R',
  0x04: 'ANALOG OUT 1L',
  0x05: 'ANALOG OUT 1R',
  0x06: 'ANALOG OUT 2L',
  0x07: 'ANALOG OUT 2R',
  0x10: 'USB IN 1',
  0x11: 'USB IN 2',
  0x12: 'USB IN 3',
  0x13: 'USB IN 4',
  0x14: 'USB OUT 1',
  0x15: 'USB OUT 2',
  0x16: 'USB OUT 3',
  0x17: 'USB OUT 4',
});

/** Build the connector-meter read for one index (`effectId` fixed to 0). */
export function buildConnectorMeterPoll(index: number, model: number): number[] {
  if (!GEN3_CONNECTOR_METER_INDICES.includes(index)) {
    throw new Error(`buildConnectorMeterPoll: index ${index} is outside the serviced table (0x00-0x07, 0x10-0x17)`);
  }
  return buildRead(SUB_CONNECTOR_METER, model, { effectId: 0, paramId: index }, 'buildConnectorMeterPoll');
}

/** Clamp a linear connector level onto the Home-meter dB map (-80..0 dB). */
export function connectorMeterDb(linear: number): number {
  const x = Number.isFinite(linear) ? Math.max(linear, CONNECTOR_METER_LINEAR_FLOOR) : CONNECTOR_METER_LINEAR_FLOOR;
  const db = 20 * Math.log10(x);
  return Math.max(CONNECTOR_METER_FLOOR_DB, Math.min(CONNECTOR_METER_CEIL_DB, db));
}

/** Map a clamped connector dB value onto the 0..1 bar fill. */
export function connectorMeterBar(db: number): number {
  return (db - CONNECTOR_METER_FLOOR_DB) / (CONNECTOR_METER_CEIL_DB - CONNECTOR_METER_FLOOR_DB);
}

/** Decoded connector-meter reply. */
export interface Gen3ConnectorMeter {
  /** The index the reply echoes (field 3). */
  readonly index: number;
  /** Connector name on FM3, or `undefined` for an index without a validated name. */
  readonly name: string | undefined;
  /** Linear amplitude from the value field. */
  readonly linear: number;
  /** Linear value reinterpreted as an f32 (identical to `linear`; kept for symmetry). */
  readonly rawF32: number;
  /** dB on the -80..0 Home-meter map. */
  readonly db: number;
  /** Bar fill 0..1. */
  readonly bar: number;
  /** True when the value sits at the display floor (silence / no signal). */
  readonly atFloor: boolean;
}

/** True when `frame` is a well-formed 0x4C connector-meter reply. */
export function isConnectorMeterResponse(frame: ArrayLike<number>, index?: number): boolean {
  try {
    parseConnectorMeter(frame, index);
    return true;
  } catch {
    return false;
  }
}

/**
 * Decode a connector-meter reply. Throws on a malformed frame, a non-zero
 * validity word, a declared payload, or an index that does not match `index`.
 */
export function parseConnectorMeter(frame: ArrayLike<number>, index?: number): Gen3ConnectorMeter {
  const match = index === undefined ? {} : { paramId: index };
  const reply = parseFunc1Reply(frame, match, 'parseConnectorMeter');
  if (reply.subOp !== SUB_CONNECTOR_METER) {
    throw new Error(`parseConnectorMeter: sub-op 0x${reply.subOp.toString(16)} is not 0x4C`);
  }
  if (reply.status !== 0) throw new Error(`parseConnectorMeter: validity word ${reply.status} carries no meter`);
  if (reply.payloadLength !== 0) {
    throw new Error(`parseConnectorMeter: declared payload ${reply.payloadLength} != 0`);
  }
  const db = connectorMeterDb(reply.valueF32);
  return {
    index: reply.paramId,
    name: GEN3_CONNECTOR_METER_NAMES_FM3[reply.paramId],
    linear: reply.valueF32,
    rawF32: reply.valueF32,
    db,
    bar: connectorMeterBar(db),
    atFloor: db <= CONNECTOR_METER_FLOOR_DB,
  };
}

// ── 0x4D — control-input ADC ───────────────────────────────────────────
//
// No request fields are used. The reply declares 8 payload bytes: four
// little-endian u16 raw 10-bit ADC samples. The jack <-> entry binding is NOT
// established (M-11), so the samples are exposed positionally and never named
// "Pedal 1/2, Switch 1/2". 0x3FF / low byte 0xFF is the reported switch-open
// sentinel; it was observed as a report, not swept.

/** func-1 sub-op: control-input ADC. */
export const SUB_CONTROL_INPUT_ADC = 0x4d;
/** Number of control-input samples in one reply. */
export const CONTROL_INPUT_SAMPLE_COUNT = 4;
/** Full-scale value of the 10-bit converters. */
export const CONTROL_INPUT_FULL_SCALE = 0x3ff;

/** Build the control-input ADC read (all fields zero, len 0). */
export function buildControlInputPoll(model: number, fields: Gen3TelemetryFieldLayout = {}): number[] {
  return buildRead(SUB_CONTROL_INPUT_ADC, model, fields, 'buildControlInputPoll');
}

/** Decoded control-input reply. */
export interface Gen3ControlInputs {
  /** Four raw u16 samples, in the device's entry order (jack binding unresolved). */
  readonly samples: readonly number[];
  /** Each sample divided by the 10-bit full scale (0..1). */
  readonly normalized: readonly number[];
}

/** True when `frame` is a well-formed 0x4D control-input reply. */
export function isControlInputResponse(frame: ArrayLike<number>): boolean {
  try {
    parseControlInputSamples(frame);
    return true;
  } catch {
    return false;
  }
}

/** Decode the four raw control-input samples. */
export function parseControlInputSamples(frame: ArrayLike<number>): Gen3ControlInputs {
  const reply = parseFunc1Reply(frame, { subOp: SUB_CONTROL_INPUT_ADC }, 'parseControlInputSamples');
  if (reply.status !== 0) throw new Error(`parseControlInputSamples: validity word ${reply.status} carries no data`);
  if (reply.payloadLength !== 8) {
    throw new Error(`parseControlInputSamples: declared payload ${reply.payloadLength} != 8`);
  }
  const view = new DataView(reply.payloadBytes.buffer, reply.payloadBytes.byteOffset, 8);
  const samples: number[] = [];
  for (let i = 0; i < CONTROL_INPUT_SAMPLE_COUNT; i++) samples.push(view.getUint16(i * 2, true));
  return { samples, normalized: samples.map((s) => s / CONTROL_INPUT_FULL_SCALE) };
}

// ── 0x9B — CPU-limit-muted flag ────────────────────────────────────────
//
// THE 7-BIT TRAP in its purest form: the logical sub-op 0x9B is sent as the two
// septets `1B 01`. A bare `9B` byte is masked by the device to 0x1B and
// dispatches the RAW PARAMETER GET instead. The reply is 23 bytes; the 5-septet
// value field is a u32 where 0 = not muted. This is a boolean, not a level.

/** func-1 sub-op: CPU-limit-muted flag. */
export const SUB_CPU_MUTE = 0x9b;
/** The two septets `0x9B` MUST travel as (the 7-bit trap). */
export const SUB_CPU_MUTE_WIRE_SEPTETS: readonly [number, number] = Object.freeze(encodeSubOp14(SUB_CPU_MUTE));

/** Build the CPU-mute read (`sub` = `1B 01`, fields zero unless overridden). */
export function buildCpuMutePoll(model: number, fields: Gen3TelemetryFieldLayout = {}): number[] {
  return buildRead(SUB_CPU_MUTE, model, fields, 'buildCpuMutePoll');
}

/** Decoded CPU-mute reply. */
export interface Gen3CpuMute {
  /** True when the CPU-limit mute banner is active (any non-zero word). */
  readonly muted: boolean;
  /** The raw u32 value field. */
  readonly rawU32: number;
}

/** True when `frame` is a well-formed 0x9B CPU-mute reply. */
export function isCpuMuteResponse(frame: ArrayLike<number>): boolean {
  try {
    parseCpuMute(frame);
    return true;
  } catch {
    return false;
  }
}

/** Decode the CPU-limit-muted flag. */
export function parseCpuMute(frame: ArrayLike<number>): Gen3CpuMute {
  const reply = parseFunc1Reply(frame, { subOp: SUB_CPU_MUTE }, 'parseCpuMute');
  if (reply.status !== 0) throw new Error(`parseCpuMute: validity word ${reply.status} carries no value`);
  if (reply.payloadLength !== 0) throw new Error(`parseCpuMute: declared payload ${reply.payloadLength} != 0`);
  return { muted: reply.valueU32 !== 0, rawU32: reply.valueU32 };
}

// ── 0x79 — block-instance flag byte ────────────────────────────────────
//
// The index rides field 4 (the 5-septet value field), 1..0xFF. The device
// replaces that field with ONE byte read from the block-instance record
// (`*(u8*)(record + 0x3C)`), so the reply does NOT echo the index — correlate
// by request order. The read is hardware-validated; the byte's MEANING is NOT
// (C-24: one non-zero sample, idx 2 = 1, in the only run). Never present it as
// bypass/enabled.

/** func-1 sub-op: block-instance flag byte. */
export const SUB_BLOCK_INSTANCE_FLAG = 0x79;

/** Build the block-instance flag read; `index` (1..0xFF) rides the value field. */
export function buildBlockInstanceFlagPoll(
  index: number,
  model: number,
  fields: Gen3TelemetryFieldLayout = {},
): number[] {
  requireGen3Model(model, 'buildBlockInstanceFlagPoll');
  requireTelemetryOp(SUB_BLOCK_INSTANCE_FLAG, 'buildBlockInstanceFlagPoll');
  if (!Number.isInteger(index) || index < 1 || index > 0xff) {
    throw new Error(`buildBlockInstanceFlagPoll: index ${index} is outside the serviced range 1..0xFF`);
  }
  return buildFunc1Request({
    model,
    subOp: SUB_BLOCK_INSTANCE_FLAG,
    effectId: fields.effectId ?? 0,
    paramId: fields.paramId ?? 0,
    value: index,
  });
}

/** Decoded block-instance flag reply. */
export interface Gen3BlockInstanceFlag {
  /** The single flag byte (low byte of the value field). */
  readonly flagByte: number;
  /** The whole 5-septet value word as read, for callers that need it. */
  readonly rawU32: number;
}

/** True when `frame` is a well-formed 0x79 block-instance flag reply. */
export function isBlockInstanceFlagResponse(frame: ArrayLike<number>): boolean {
  try {
    parseBlockInstanceFlag(frame);
    return true;
  } catch {
    return false;
  }
}

/**
 * Decode the block-instance flag byte. The index is NOT echoed by the device —
 * the caller correlates the reply with the request it sent.
 */
export function parseBlockInstanceFlag(frame: ArrayLike<number>): Gen3BlockInstanceFlag {
  const reply = parseFunc1Reply(frame, { subOp: SUB_BLOCK_INSTANCE_FLAG }, 'parseBlockInstanceFlag');
  if (reply.status !== 0) throw new Error(`parseBlockInstanceFlag: validity word ${reply.status} carries no value`);
  if (reply.payloadLength !== 0) {
    throw new Error(`parseBlockInstanceFlag: declared payload ${reply.payloadLength} != 0`);
  }
  return { flagByte: reply.valueU32 & 0xff, rawU32: reply.valueU32 };
}

// ── shared display math ────────────────────────────────────────────────

/**
 * Linear amplitude → dB (`20*log10`). `floorDb` (default `-Infinity`) is
 * returned for exact silence and clamps the result; pass `-80` for a display
 * floor. Grid levels are unclamped by default because the device really does
 * report values below any UI floor (e.g. -95 dB, denormals at -728 dB).
 */
export function linearToDb(linear: number, floorDb = Number.NEGATIVE_INFINITY): number {
  if (!(linear > 0) || !Number.isFinite(linear)) return floorDb;
  return Math.max(floorDb, 20 * Math.log10(linear));
}
