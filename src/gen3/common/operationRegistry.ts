/**
 * C8 — the gen-3 COMMAND REGISTRY: one contract per namespace-qualified key.
 *
 * ## What was wrong
 *
 * Command tables in this package were keyed by a bare numeric `func` or `sub-op`
 * (`GEN3_RESPONSE_LENGTHS[0x19]`, `GEN3_TELEMETRY_OPS.find(op => op.subOp === n)`,
 * `GEN3_GATED_SUBOPS.find(entry => entry.subOp === n)`). The canonical spec's 13
 * `namespaceCollisions` prove that a number is not an identity: top-level `0x19`
 * (cab/IR dump), fn-1 sub `0x19` (monitor read) and monitor address `0x23`
 * (tuner) are three operations. A table keyed by the number merges them.
 *
 * ## What this module provides
 *
 * - {@link GEN3_COMMAND_REGISTRY} — every gen-3-family operation, keyed by
 *   `canonicalOperationKey(namespace, func, sub?)` (`top:0x19`,
 *   `sub:0x01/0x19`, `mon:0x23`, `ipc:0x20`, …). Each contract states its
 *   position (namespace/func/sub), the PLANE it rides, its direction, and the
 *   devices on which it is evidenced / confirmed-unsupported / unassessed.
 * - {@link gen3Command} — lookup by a key. A NUMBER argument throws, because a
 *   number is exactly the ambiguity this module removes.
 * - {@link gen3CommandKey} — build a key from namespace/func/sub.
 *
 * No aggregate "supported" boolean exists per command: the three device lists
 * are independent evidence facets (C10/C12 discipline).
 *
 * Pure data + lookup, browser-safe.
 */
import {
  canonicalOperationKey,
  toCanonicalOperationKey,
} from '../../core/protocol/registry/operationKeys.js';
import type {
  DeviceSlug,
  EvidenceClass,
  OperationNamespace,
} from '../../core/protocol/registry/index.js';

/** Which plane an operation rides (top-level dispatch is not a parameter plane). */
export type OperationPlane =
  | 'top-level-dispatch'
  | 'gen3-subop'
  | 'am4-action-header'
  | 'vp4-length-header'
  | 'transfer'
  | 'monitor'
  | 'internal-ipc'
  | 'editor-cab-path'
  | 'event'
  | 'pseudo-block';

export type OperationDirection = 'read' | 'write' | 'both' | 'internal';

/** Devices that share the gen-3 fn-1 sub-op plane (AM4 is deliberately absent). */
export const GEN3_FAMILY_DEVICES: readonly DeviceSlug[] = Object.freeze(['fm3', 'fm9', 'axe-fx-iii', 'vp4']);

/** One namespace-qualified operation contract. */
export interface Gen3CommandContract {
  /** Canonical key (`top:0x19`, `sub:0x01/0x19`, `mon:0x23`, …). Unique. */
  readonly id: string;
  readonly namespace: OperationNamespace;
  readonly func: number;
  readonly sub?: number;
  readonly title: string;
  readonly plane: OperationPlane;
  readonly direction: OperationDirection;
  /** Devices on which the operation is evidenced (any evidence class). */
  readonly evidencedOn: readonly DeviceSlug[];
  /** Devices whose own artifact shows the slot absent/default on that build. */
  readonly confirmedUnsupportedOn: readonly DeviceSlug[];
  /** Devices the registry does not assess — `unknown`, never "unsupported". */
  readonly unknownOn: readonly DeviceSlug[];
  readonly evidence: EvidenceClass;
  readonly src: string;
  readonly unknowns?: readonly string[];
}

interface CommandOptions {
  readonly evidencedOn?: readonly DeviceSlug[];
  readonly confirmedUnsupportedOn?: readonly DeviceSlug[];
  readonly unknownOn?: readonly DeviceSlug[];
  readonly unknowns?: readonly string[];
  /** Device scope for a plane-level identity (`param:am4`). */
  readonly device?: DeviceSlug;
}

const NONE: readonly DeviceSlug[] = Object.freeze([]);

function cmd(
  namespace: OperationNamespace,
  func: number,
  sub: number | undefined,
  title: string,
  plane: OperationPlane,
  direction: OperationDirection,
  evidence: EvidenceClass,
  src: string,
  opts: CommandOptions = {},
): Gen3CommandContract {
  const evidencedOn = Object.freeze([...(opts.evidencedOn ?? NONE)]);
  const confirmedUnsupportedOn = Object.freeze([...(opts.confirmedUnsupportedOn ?? NONE)]);
  const unknownOn = Object.freeze(
    (opts.unknownOn ?? GEN3_FAMILY_DEVICES).filter(
      (device) => !evidencedOn.includes(device) && !confirmedUnsupportedOn.includes(device),
    ),
  );
  return Object.freeze({
    id: canonicalOperationKey(namespace, func, sub, opts.device),
    namespace,
    func,
    ...(sub !== undefined ? { sub } : {}),
    title,
    plane,
    direction,
    evidencedOn,
    confirmedUnsupportedOn,
    unknownOn,
    evidence,
    src,
    ...(opts.unknowns !== undefined ? { unknowns: Object.freeze([...opts.unknowns]) } : {}),
  });
}

/**
 * Every gen-3-family operation this package names, by qualified key.
 *
 * The list deliberately contains the collision members (both sides) and the
 * nine divergence funcs; a new table entry MUST pick a namespace.
 */
export const GEN3_COMMAND_REGISTRY: readonly Gen3CommandContract[] = Object.freeze([
  // ── top-level dispatch (frame byte 5) ──────────────────────────────────────
  cmd('external_top', 0x00, undefined, 'model / applicability gate (model 0x7F = any model)', 'top-level-dispatch', 'both', 'Documented', 'ARCHITECTURE §7.2 row 0x00', { evidencedOn: ['fm3', 'vp4'], unknownOn: ['fm9', 'axe-fx-iii', 'am4'] }),
  cmd('external_top', 0x01, undefined, 'func-1 parameter/telemetry machine', 'top-level-dispatch', 'both', 'Physical-device-validated', 'DP §2.4/§3/§4; P-AM4 §4; P-VP4 §5', { evidencedOn: GEN3_FAMILY_DEVICES }),
  cmd('external_top', 0x04, undefined, 'SysEx re-emit primitive', 'top-level-dispatch', 'write', 'Statically-identified', 'DP §2.8', { evidencedOn: ['fm3', 'axe-fx-iii'], confirmedUnsupportedOn: ['vp4'], unknownOn: ['fm9', 'am4'] }),
  cmd('external_top', 0x0a, undefined, 'SET_BYPASS (top-level, hardware-exercised)', 'top-level-dispatch', 'write', 'Physical-device-validated', 'DP §2.5', { evidencedOn: ['fm3'] }),
  cmd('external_top', 0x0c, undefined, 'SET_GET scene', 'top-level-dispatch', 'both', 'Physical-device-validated', 'DP §3.1 (FM9 round-trip)', { evidencedOn: ['fm3', 'fm9', 'vp4'], unknownOn: ['axe-fx-iii', 'am4'] }),
  cmd('external_top', 0x10, undefined, 'TAP_TEMPO (top-level, frame byte 5)', 'top-level-dispatch', 'write', 'Documented', 'SPEC §namespaceCollisions 0x10', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('external_top', 0x12, undefined, 'EVENT_INJECT (top-level)', 'top-level-dispatch', 'write', 'Documented', 'SPEC §namespaceCollisions 0x12', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('external_top', 0x13, undefined, 'STATUS_DUMP (top-level)', 'top-level-dispatch', 'read', 'Physical-device-validated', 'SPEC §namespaceCollisions 0x13; DP §2.5', { evidencedOn: ['fm3', 'fm9'], unknownOn: ['axe-fx-iii', 'am4', 'vp4'] }),
  cmd('external_top', 0x14, undefined, 'tempo GET/SET', 'top-level-dispatch', 'both', 'Physical-device-validated', 'funcWrites.ts / SPEC func:0x14', { evidencedOn: ['fm3', 'axe-fx-iii'], unknownOn: ['fm9', 'am4', 'vp4'] }),
  cmd('external_top', 0x19, undefined, 'CAB_IR_DUMP (top-level)', 'top-level-dispatch', 'read', 'Documented', 'SPEC §namespaceCollisions 0x19; devices gen3/userCabDump.ts', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('external_top', 0x1b, undefined, 'unmapped/error on FM3; a VP4-only live function on 0x14', 'top-level-dispatch', 'internal', 'Blocked/Unresolved', 'SPEC §namespaceCollisions 0x1B; P-VP4 §10 item 3', { evidencedOn: ['vp4'], confirmedUnsupportedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4'], unknowns: ['VP4 handler 0x8000f2dc is undocumented — semantic Blocked'] }),
  cmd('external_top', 0x1c, undefined, 'top-level transfer addition (III editor 1.15.04), unclassified', 'top-level-dispatch', 'internal', 'Blocked/Unresolved', 'P-III §2.3; ARCHITECTURE §7.2', { evidencedOn: [], unknownOn: ['fm3', 'fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('external_top', 0x1f, undefined, 'BLOCK_DUMP (top-level)', 'top-level-dispatch', 'read', 'Physical-device-validated', 'SPEC §namespaceCollisions 0x1F; P-FM9 catalogue correction #1', { evidencedOn: ['fm3'], confirmedUnsupportedOn: ['fm9'], unknownOn: ['axe-fx-iii', 'am4', 'vp4'] }),
  cmd('external_top', 0x47, undefined, 'identity request', 'top-level-dispatch', 'read', 'Statically-identified', 'systemReads.ts / SPEC func:0x47', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('external_top', 0x56, undefined, 'transfer-layer stub (III editor 1.15.04)', 'transfer', 'internal', 'Blocked/Unresolved', 'SPEC §namespaceCollisions 0x56', { evidencedOn: [], unknownOn: ['fm3', 'fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('external_top', 0x5a, undefined, 'generic large-record cab group (0x5A/0x5B/0x5C, write)', 'transfer', 'write', 'Documented', 'SPEC §namespaceCollisions 0x5A-0x5C; shared/largeRecord.ts', { evidencedOn: ['fm9', 'axe-fx-iii'], confirmedUnsupportedOn: ['fm3'], unknownOn: ['am4', 'vp4'] }),
  cmd('external_top', 0x5b, undefined, 'generic large-record cab group (0x5A/0x5B/0x5C, write)', 'transfer', 'write', 'Documented', 'SPEC §namespaceCollisions 0x5A-0x5C; shared/largeRecord.ts', { evidencedOn: ['fm9', 'axe-fx-iii'], confirmedUnsupportedOn: ['fm3'], unknownOn: ['am4', 'vp4'] }),
  cmd('external_top', 0x5c, undefined, 'generic large-record cab group (0x5A/0x5B/0x5C, write)', 'transfer', 'write', 'Documented', 'SPEC §namespaceCollisions 0x5A-0x5C; shared/largeRecord.ts', { evidencedOn: ['fm9', 'axe-fx-iii'], confirmedUnsupportedOn: ['fm3'], unknownOn: ['am4', 'vp4'] }),
  cmd('external_top', 0x5d, undefined, 'chunk upload A begin (0x5D/0x5E/0x5F)', 'transfer', 'write', 'Statically-identified', 'ARCHITECTURE §7.2 row 0x5D; P-VP4 §4', { evidencedOn: ['fm3', 'axe-fx-iii', 'am4'], confirmedUnsupportedOn: ['vp4'], unknownOn: ['fm9'] }),
  cmd('external_top', 0x60, undefined, 'chunk transfer begin (0x60/0x61/0x62)', 'transfer', 'write', 'Statically-identified', 'ARCHITECTURE §7.2 row 0x60; P-VP4 §6', { evidencedOn: ['am4', 'vp4'], unknownOn: ['fm3', 'fm9', 'axe-fx-iii'] }),
  cmd('external_top', 0x64, undefined, 'error / acknowledgement channel', 'top-level-dispatch', 'both', 'Physical-device-validated', 'ack.ts / SPEC §errorCodes', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('external_top', 0x67, undefined, 'FullRes cab IR stream (top-level)', 'transfer', 'read', 'Statically-identified', 'ARCHITECTURE §7.2 row 0x67; fullResIr.ts', { evidencedOn: ['fm9', 'axe-fx-iii'], confirmedUnsupportedOn: ['fm3'], unknownOn: ['am4', 'vp4'] }),
  cmd('external_top', 0x6d, undefined, 'pre-table transfer guard (0x6D/0x6E/0x6F)', 'transfer', 'write', 'Statically-identified', 'P-VP4 §2 step 4; P-AM4 §2', { evidencedOn: ['fm3'], confirmedUnsupportedOn: ['am4', 'vp4'], unknownOn: ['fm9', 'axe-fx-iii'] }),
  cmd('external_top', 0x77, undefined, 'preset dump/restore begin', 'transfer', 'both', 'Offline-validated', 'transfer.ts / SPEC func:0x77', { evidencedOn: ['fm3', 'am4'], unknownOn: ['fm9', 'axe-fx-iii', 'vp4'] }),
  cmd('external_top', 0x7a, undefined, 'user CAB/IR restore begin', 'transfer', 'write', 'Offline-validated', 'transfer.ts / SPEC func:0x7A', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('external_top', 0x7f, undefined, 'firmware transfer finalise (never built)', 'transfer', 'write', 'Blocked/Unresolved', 'transfer.ts GEN3_TRANSFER_FIRMWARE_GATE', { evidencedOn: ['fm3', 'am4', 'vp4'], unknownOn: ['fm9', 'axe-fx-iii'] }),

  // ── func-1 sub plane (the 14-bit field at bytes 6-7) ───────────────────────
  cmd('func1_sub', 0x01, 0x01, 'block descriptor read', 'gen3-subop', 'read', 'Physical-device-validated', 'blockReads.ts / SPEC func:0x01/sub:0x01', { evidencedOn: ['fm3'] }),
  cmd('func1_sub', 0x01, 0x10, 'looper control group (func-1 sub plane)', 'gen3-subop', 'both', 'Documented', 'SPEC §namespaceCollisions 0x10', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('func1_sub', 0x01, 0x12, 'SET_BYPASS (func-1 sub plane)', 'gen3-subop', 'write', 'Documented', 'SPEC §namespaceCollisions 0x12; writeOps.ts', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('func1_sub', 0x01, 0x13, 'dual-path accessor (func-1 sub plane)', 'gen3-subop', 'both', 'Documented', 'SPEC §namespaceCollisions 0x13', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('func1_sub', 0x01, 0x19, 'monitor/telemetry read (func-1 sub plane)', 'gen3-subop', 'read', 'Physical-device-validated', 'SPEC §namespaceCollisions 0x19; telemetry.ts', { evidencedOn: ['fm3'] }),
  cmd('func1_sub', 0x01, 0x1a, 'value + 32-byte label read', 'gen3-subop', 'read', 'Documented', 'readPolls.ts / SPEC func:0x01/sub:0x1A', { evidencedOn: ['fm3'] }),
  cmd('func1_sub', 0x01, 0x1b, 'raw parameter GET (func-1 sub plane)', 'gen3-subop', 'read', 'Physical-device-validated', 'SPEC §namespaceCollisions 0x1B; readPolls.ts', { evidencedOn: ['fm3'] }),
  cmd('func1_sub', 0x01, 0x1c, 'parameter-definition record view', 'gen3-subop', 'read', 'Physical-device-validated', 'simResponders.ts / P-FM9 §3; P-III §2.2', { evidencedOn: ['fm3', 'fm9', 'axe-fx-iii'] }),
  cmd('func1_sub', 0x01, 0x1f, 'enum label view (logical sub 0x1F, wire 1F 00)', 'gen3-subop', 'read', 'Physical-device-validated', 'setParam.ts SUB_ACTION_ENUM_LABEL; P-FM9 §3', { evidencedOn: ['fm3', 'fm9', 'axe-fx-iii'] }),
  cmd('func1_sub', 0x01, 0x20, 'grid INPUT level (2 x f32)', 'gen3-subop', 'read', 'Physical-device-validated', 'telemetry.ts / DP §2.7', { evidencedOn: ['fm3'] }),
  cmd('func1_sub', 0x01, 0x21, 'grid OUTPUT level (2 x f32)', 'gen3-subop', 'read', 'Physical-device-validated', 'telemetry.ts / DP §2.7', { evidencedOn: ['fm3'] }),
  cmd('func1_sub', 0x01, 0x23, 'graph curve / looper waveform read', 'gen3-subop', 'read', 'Physical-device-validated', 'telemetry.ts / DP §2.7', { evidencedOn: ['fm3'] }),
  cmd('func1_sub', 0x01, 0x29, 'current preset name read', 'gen3-subop', 'read', 'Statically-identified', 'localReads.ts', { evidencedOn: ['fm3'] }),
  cmd('func1_sub', 0x01, 0x2a, 'stored slot name read', 'gen3-subop', 'read', 'Statically-identified', 'localReads.ts', { evidencedOn: ['fm3', 'axe-fx-iii', 'fm9'] }),
  cmd('func1_sub', 0x01, 0x2c, 'current scene read', 'gen3-subop', 'read', 'Physical-device-validated', 'localReads.ts', { evidencedOn: ['fm3'] }),
  cmd('func1_sub', 0x01, 0x2d, 'scene names read', 'gen3-subop', 'read', 'Statically-identified', 'localReads.ts', { evidencedOn: ['fm3'] }),
  cmd('func1_sub', 0x01, 0x2e, 'status record + grid cells poll', 'gen3-subop', 'read', 'Physical-device-validated', 'statusRecord.ts / DP §2.6', { evidencedOn: ['fm3', 'fm9', 'axe-fx-iii'] }),
  cmd('func1_sub', 0x01, 0x2f, 'grid cells (smaller poll)', 'gen3-subop', 'read', 'Physical-device-validated', 'DP §2.7 (C-16 byte-identical to 0x2E +0x130)', { evidencedOn: ['fm3'] }),
  cmd('func1_sub', 0x01, 0x31, 'selector index read', 'gen3-subop', 'read', 'Physical-device-validated', 'localReads.ts', { evidencedOn: ['fm3'] }),
  cmd('func1_sub', 0x01, 0x4c, 'connector meter (one f32)', 'gen3-subop', 'read', 'Physical-device-validated', 'telemetry.ts / DP §2.7', { evidencedOn: ['fm3'] }),
  cmd('func1_sub', 0x01, 0x4d, 'control-input ADC (4 x u16)', 'gen3-subop', 'read', 'Physical-device-validated', 'telemetry.ts / DP §2.7', { evidencedOn: ['fm3'] }),
  cmd('func1_sub', 0x01, 0x56, 'enum/model label read (DSP-forwarded)', 'gen3-subop', 'read', 'Documented', 'SPEC §namespaceCollisions 0x56', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('func1_sub', 0x01, 0x5a, 'tableB read (unrelated to the 0x5A top-level cab group)', 'gen3-subop', 'read', 'Documented', 'SPEC §namespaceCollisions 0x5A-0x5C', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('func1_sub', 0x01, 0x5b, 'tableB read (unrelated to the 0x5B top-level cab group)', 'gen3-subop', 'read', 'Documented', 'SPEC §namespaceCollisions 0x5A-0x5C', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('func1_sub', 0x01, 0x5c, 'tableB read (unrelated to the 0x5C top-level cab group)', 'gen3-subop', 'read', 'Documented', 'SPEC §namespaceCollisions 0x5A-0x5C', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('func1_sub', 0x01, 0x67, 'forwarded read', 'gen3-subop', 'read', 'Blocked/Unresolved', 'SPEC §namespaceCollisions 0x67-0x69', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('func1_sub', 0x01, 0x68, 'III cab-bank read', 'gen3-subop', 'read', 'Documented', 'SPEC §namespaceCollisions 0x67-0x69; cache/gen3WalkModel.ts', { evidencedOn: ['axe-fx-iii'], unknownOn: ['fm3', 'fm9', 'am4', 'vp4'] }),
  cmd('func1_sub', 0x01, 0x69, 'transfer-session STATE peek', 'gen3-subop', 'read', 'Statically-identified', 'transferSession.ts', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('func1_sub', 0x01, 0x79, 'block-instance flag byte', 'gen3-subop', 'read', 'Physical-device-validated', 'telemetry.ts / DP §2.7 (C-24: meaning unresolved)', { evidencedOn: ['fm3'], unknowns: ['the flag byte meaning is unresolved (C-24)'] }),
  cmd('func1_sub', 0x01, 0x9a, 'unclassified forwarded sub', 'gen3-subop', 'internal', 'Blocked/Unresolved', 'SPEC §namespaceCollisions 0x9A', { evidencedOn: [], unknownOn: GEN3_FAMILY_DEVICES }),
  cmd('func1_sub', 0x01, 0x9b, 'CPU-limit-muted flag (wire 1B 01)', 'gen3-subop', 'read', 'Physical-device-validated', 'telemetry.ts / DP §2.7', { evidencedOn: ['fm3'] }),
  cmd('func1_sub', 0x01, 0x9f, 'preset header (logical sub 0x9F, wire 1F 01)', 'gen3-subop', 'read', 'Physical-device-validated', 'presetHeader.ts / U2 round 2 (C-01)', { evidencedOn: ['fm3'] }),

  // ── monitor / internal / editor / event namespaces (NOT SysEx func numbers) ─
  cmd('monitor_addr', 0x23, undefined, 'tuner pseudo-address 0x23 carried inside sub 0x19', 'monitor', 'read', 'Physical-device-validated', 'SPEC §namespaceCollisions 0x19/0x23; DP §2.7', { evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('internal_ipc', 0x20, undefined, 'MB_A doorbell word', 'internal-ipc', 'internal', 'Statically-identified', 'SPEC §namespaceCollisions 0x20/0x21 (I-01)', { evidencedOn: [], unknownOn: GEN3_FAMILY_DEVICES }),
  cmd('internal_ipc', 0x21, undefined, 'MB_A interlock word', 'internal-ipc', 'internal', 'Statically-identified', 'SPEC §namespaceCollisions 0x20/0x21 (I-01)', { evidencedOn: [], unknownOn: GEN3_FAMILY_DEVICES }),
  cmd('internal_ipc', 0x9a, undefined, 'MB_B ack subcommand', 'internal-ipc', 'internal', 'Statically-identified', 'SPEC §namespaceCollisions 0x9A (I-01)', { evidencedOn: [], unknownOn: GEN3_FAMILY_DEVICES }),
  cmd('editor_cab_path', 0x9f, undefined, 'editor cab/IR record read with stride 0x220 (C-01 OPEN)', 'editor-cab-path', 'read', 'Blocked/Unresolved', 'SPEC §namespaceCollisions 0x9F; conflict C-01', { evidencedOn: [], unknownOn: GEN3_FAMILY_DEVICES, unknowns: ['one wire contract, two competing payload interpretations — do not encode a single layout'] }),
  cmd('event', 0x1b, undefined, 'UI control event emitted by sub 0x81/0x79', 'event', 'internal', 'Statically-identified', 'SPEC §namespaceCollisions 0x1B', { evidencedOn: [], unknownOn: GEN3_FAMILY_DEVICES }),
  cmd('pseudo_block', 0xce, undefined, 'AM4/VP4 pidLow pseudo-block (system registers)', 'pseudo-block', 'both', 'Statically-identified', 'ARCHITECTURE §7.1; P-AM4 §4', { evidencedOn: ['am4'], unknownOn: ['fm3', 'fm9', 'axe-fx-iii', 'vp4'] }),

  // ── parameter planes (C7): a plane is an operation identity too ─────────────
  cmd('parameter_plane', 0x01, undefined, 'FM3 parameter plane (14-bit sub-op, f32-in-5 value)', 'gen3-subop', 'both', 'Physical-device-validated', 'registry FM3 parameterPlane', { device: 'fm3', evidencedOn: ['fm3'], unknownOn: ['fm9', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('parameter_plane', 0x01, undefined, 'FM9 parameter plane (inherited sub-op model, continuous path proven)', 'gen3-subop', 'both', 'Physical-device-validated', 'registry FM9 parameterPlane', { device: 'fm9', evidencedOn: ['fm9'], unknownOn: ['fm3', 'axe-fx-iii', 'am4', 'vp4'] }),
  cmd('parameter_plane', 0x01, undefined, 'III parameter plane (sub-op, 0x52 continuous / 0x09 typed)', 'gen3-subop', 'both', 'Physical-device-validated', 'registry III parameterPlane', { device: 'axe-fx-iii', evidencedOn: ['axe-fx-iii'], unknownOn: ['fm3', 'fm9', 'am4', 'vp4'] }),
  cmd('parameter_plane', 0x01, undefined, 'AM4 parameter plane (action header; pidLow = block type; sliding-8to7)', 'am4-action-header', 'both', 'Statically-identified', 'registry AM4 parameterPlane; P-AM4 §4', { device: 'am4', evidencedOn: ['am4'], unknownOn: ['fm3', 'fm9', 'axe-fx-iii', 'vp4'] }),
  cmd('parameter_plane', 0x01, undefined, 'VP4 parameter plane (length header; len selects read/write; VP4-F7 OPEN)', 'vp4-length-header', 'both', 'Statically-identified', 'registry VP4 parameterPlane; P-VP4 §5', { device: 'vp4', evidencedOn: ['vp4'], unknownOn: ['fm3', 'fm9', 'axe-fx-iii', 'am4'], unknowns: ['VP4-F7: value bit order is OPEN — writes are not qualified'] }),
]);

const BY_KEY: ReadonlyMap<string, Gen3CommandContract> = new Map(
  GEN3_COMMAND_REGISTRY.map((contract) => [contract.id, contract]),
);

/** Build a qualified command key (`gen3CommandKey('func1_sub', 0x01, 0x19)`). */
export function gen3CommandKey(namespace: OperationNamespace, func: number, sub?: number): string {
  return canonicalOperationKey(namespace, func, sub);
}

/**
 * Look up one command contract by a qualified key.
 *
 * Accepts the flat availability vocabulary too (`func:0x01/sub:0x2E`), because
 * that is what the capability registry ships. A NUMBER argument throws: "which
 * 0x19?" is the ambiguity C8 removes.
 */
export function gen3Command(id: string | number): Gen3CommandContract | undefined {
  const key = toCanonicalOperationKey(id);
  return BY_KEY.get(key);
}

/** Like {@link gen3Command} but throws when the key is not in the registry. */
export function requireGen3Command(id: string | number): Gen3CommandContract {
  const contract = gen3Command(id);
  if (contract === undefined) {
    throw new Error(`gen3Command: no contract for "${String(id)}" — every command table entry must pick a namespace`);
  }
  return contract;
}
