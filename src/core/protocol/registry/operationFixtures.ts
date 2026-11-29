/**
 * C8 — the two checked-in collision fixtures.
 *
 * 1. {@link NAMESPACE_COLLISION_FIXTURE} — the canonical spec's 13
 *    `namespaceCollisions` entries (`gen3-protocol-spec.json`). Each entry lists
 *    the namespaces that share one numeric id. A test asserts every member gets
 *    a DISTINCT namespace-qualified key and a DISTINCT semantic, so a future
 *    "helpful" unification of, say, top-level `0x19` with fn-1 sub `0x19` fails
 *    loudly.
 *
 * 2. {@link DEVICE_DIVERGENCE_FIXTURE} — the nine same-func / different-device
 *    semantics cases that ARCHITECTURE §7.2 makes load-bearing (`func`-only keys
 *    are *wrong*, not just ambiguous, at least nine times). Each case carries the
 *    per-device semantic AND the capability-registry availability state the
 *    profile declares, so the fixture and the registry cannot drift apart.
 *
 * Sources:
 *   - `gen3-protocol-spec.json` § `namespaceCollisions` (13 entries).
 *   - `multidevice/core/ARCHITECTURE.md` §7.1 (collision rules) and §7.2
 *     (the divergence table).
 *   - `multidevice/core/DEHARDCODE-REQUIREMENTS.md` §9 (C8) and §0.3.
 *
 * This module is DATA only: no codec, no I/O, browser-safe.
 */
import type { Availability, DeviceSlug } from './types.js';
import type { OperationNamespace } from './operationKeys.js';

/** One namespace that uses a shared numeric id. */
export interface CollisionMember {
  readonly namespace: OperationNamespace;
  readonly func: number;
  readonly sub?: number;
  /** The wire field as captured, when the member is a wire field (`'1F 01'`). */
  readonly wire?: string;
  /** What this member MEANS in its own namespace. */
  readonly meaning: string;
}

/** One of the 13 documented namespace collisions. */
export interface NamespaceCollision {
  /** The shared number, as the spec states it (`'0x19'`, `'0x20/0x21'`). */
  readonly number: string;
  readonly rule: string;
  readonly source: string;
  readonly members: readonly CollisionMember[];
}

/** The canonical spec's 13 `namespaceCollisions` entries, verbatim in scope. */
export const NAMESPACE_COLLISION_FIXTURE: readonly NamespaceCollision[] = Object.freeze([
  Object.freeze({
    number: '0x10',
    rule: 'distinguished by frame position; never alias one to the other (C-27)',
    source: 'SPEC §namespaceCollisions[0]',
    members: Object.freeze([
      Object.freeze({ namespace: 'external_top', func: 0x10, meaning: 'TAP_TEMPO (top-level, frame byte 5)' }),
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x10, meaning: 'looper control group (func-1 sub plane)' }),
    ]),
  }),
  Object.freeze({
    number: '0x12',
    rule: 'same value, different operation',
    source: 'SPEC §namespaceCollisions[1]',
    members: Object.freeze([
      Object.freeze({ namespace: 'external_top', func: 0x12, meaning: 'EVENT_INJECT (top-level)' }),
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x12, meaning: 'SET_BYPASS (func-1 sub plane)' }),
    ]),
  }),
  Object.freeze({
    number: '0x13',
    rule: 'same value, different operation',
    source: 'SPEC §namespaceCollisions[2]',
    members: Object.freeze([
      Object.freeze({ namespace: 'external_top', func: 0x13, meaning: 'STATUS_DUMP (top-level)' }),
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x13, meaning: 'dual-path accessor (func-1 sub plane)' }),
    ]),
  }),
  Object.freeze({
    number: '0x19',
    rule: 'three distinct things; the tuner address is not the sub-op',
    source: 'SPEC §namespaceCollisions[3]',
    members: Object.freeze([
      Object.freeze({ namespace: 'external_top', func: 0x19, meaning: 'CAB_IR_DUMP (top-level)' }),
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x19, meaning: 'monitor/telemetry read (func-1 sub plane)' }),
      Object.freeze({ namespace: 'monitor_addr', func: 0x23, meaning: 'tuner pseudo-address 0x23 carried inside sub 0x19' }),
    ]),
  }),
  Object.freeze({
    number: '0x1B',
    rule: 'three namespaces',
    source: 'SPEC §namespaceCollisions[4]; G-VP4 catalogue finding #5',
    members: Object.freeze([
      Object.freeze({ namespace: 'external_top', func: 0x1b, meaning: 'unmapped/error on FM3; a VP4-only live function on 0x14' }),
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x1b, meaning: 'raw parameter GET (func-1 sub plane)' }),
      Object.freeze({ namespace: 'event', func: 0x1b, meaning: 'UI control event emitted by sub 0x81/0x79' }),
    ]),
  }),
  Object.freeze({
    number: '0x1F',
    rule: 'wire 1F 00 and 1F 01 are DIFFERENT sub-ops (C-14)',
    source: 'SPEC §namespaceCollisions[5]',
    members: Object.freeze([
      Object.freeze({ namespace: 'external_top', func: 0x1f, meaning: 'BLOCK_DUMP (top-level)' }),
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x1f, wire: '1F 00', meaning: 'enum label view (logical sub 0x1F)' }),
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x9f, wire: '1F 01', meaning: 'preset header (logical sub 0x9F)' }),
    ]),
  }),
  Object.freeze({
    number: '0x23',
    rule: 'numeric equality only (C-27)',
    source: 'SPEC §namespaceCollisions[6]',
    members: Object.freeze([
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x23, meaning: 'graph curve / looper waveform read' }),
      Object.freeze({ namespace: 'monitor_addr', func: 0x23, meaning: 'tuner address inside sub 0x19 (eid field 0x23)' }),
    ]),
  }),
  Object.freeze({
    number: '0x9F',
    rule: 'one wire contract, two competing payload interpretations — do not encode a single layout',
    source: 'SPEC §namespaceCollisions[7]; conflict C-01 OPEN',
    members: Object.freeze([
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x9f, wire: '1F 01', meaning: 'preset header (ARM-local, slot -> 0x130-byte record)' }),
      Object.freeze({ namespace: 'editor_cab_path', func: 0x9f, meaning: 'editor cab/IR record read with stride 0x220 (C-01 OPEN)' }),
    ]),
  }),
  Object.freeze({
    number: '0x20/0x21',
    rule: 'internal mailbox words share numbers with the external sub-ops that ride the mailbox',
    source: 'SPEC §namespaceCollisions[8]',
    members: Object.freeze([
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x20, meaning: 'grid INPUT level (2 x f32)' }),
      Object.freeze({ namespace: 'internal_ipc', func: 0x20, meaning: 'MB_A doorbell word' }),
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x21, meaning: 'grid OUTPUT level (2 x f32)' }),
      Object.freeze({ namespace: 'internal_ipc', func: 0x21, meaning: 'MB_A interlock word' }),
    ]),
  }),
  Object.freeze({
    number: '0x9A',
    rule: 'internal IPC subcommands are NOT external SysEx sub-ops (I-01)',
    source: 'SPEC §namespaceCollisions[9]',
    members: Object.freeze([
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x9a, meaning: 'unclassified forwarded sub' }),
      Object.freeze({ namespace: 'internal_ipc', func: 0x9a, meaning: 'MB_B ack subcommand' }),
    ]),
  }),
  Object.freeze({
    number: '0x56',
    rule: 'different frame position and different device set; never alias',
    source: 'SPEC §namespaceCollisions[10]',
    members: Object.freeze([
      Object.freeze({ namespace: 'external_top', func: 0x56, meaning: 'transfer-layer stub (III editor 1.15.04)' }),
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x56, meaning: 'enum/model label read (DSP-forwarded)' }),
    ]),
  }),
  Object.freeze({
    number: '0x5A-0x5C',
    rule: 'top-level family vs func-1 sub namespace',
    source: 'SPEC §namespaceCollisions[11]',
    members: Object.freeze([
      Object.freeze({ namespace: 'external_top', func: 0x5a, meaning: 'generic large-record cab group (write)' }),
      Object.freeze({ namespace: 'external_top', func: 0x5b, meaning: 'generic large-record cab group (write)' }),
      Object.freeze({ namespace: 'external_top', func: 0x5c, meaning: 'generic large-record cab group (write)' }),
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x5a, meaning: 'tableB read (unrelated to the cab group)' }),
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x5b, meaning: 'tableB read (unrelated to the cab group)' }),
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x5c, meaning: 'tableB read (unrelated to the cab group)' }),
    ]),
  }),
  Object.freeze({
    number: '0x67-0x69',
    rule: 'the same numbers mean unrelated things in the two namespaces',
    source: 'SPEC §namespaceCollisions[12]',
    members: Object.freeze([
      Object.freeze({ namespace: 'external_top', func: 0x67, meaning: 'FullRes cab IR stream (read)' }),
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x67, meaning: 'forwarded read' }),
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x68, meaning: 'III cab-bank read' }),
      Object.freeze({ namespace: 'func1_sub', func: 0x01, sub: 0x69, meaning: 'transfer-session STATE peek' }),
    ]),
  }),
]);

/** One device's meaning for a shared func id. */
export interface DivergenceDevice {
  readonly device: DeviceSlug;
  readonly semantic: string;
  /** What `DeviceProfile.availability` must say for the case's `registryKey`. */
  readonly availability: Availability;
  /** Optional note where the registry deliberately does NOT assess the op. */
  readonly note?: string;
}

/**
 * One same-func / different-device case. `registryKey` is the flat capability
 * vocabulary so the fixture asserts against the single source of device facts.
 */
export interface DeviceDivergence {
  readonly id: string;
  readonly number: string;
  readonly namespace: OperationNamespace;
  readonly func: number;
  readonly sub?: number;
  readonly registryKey: string;
  readonly source: string;
  readonly devices: readonly DivergenceDevice[];
}

/**
 * The nine device-semantic divergences (ARCHITECTURE §7.2).
 *
 * Scope note: §7.2 also lists top-level `0x1C` and `0x54/55/56`; both are
 * *unclassified on every device* (no two devices assign a different evidenced
 * meaning), so they are namespace collisions only and are covered by
 * {@link NAMESPACE_COLLISION_FIXTURE} — not by this 9-case divergence fixture.
 */
export const DEVICE_DIVERGENCE_FIXTURE: readonly DeviceDivergence[] = Object.freeze([
  Object.freeze({
    id: 'model-gate-0x00',
    number: '0x00',
    namespace: 'external_top',
    func: 0x00,
    registryKey: 'func:0x00',
    source: 'ARCHITECTURE §7.2 row 0x00',
    devices: Object.freeze([
      Object.freeze({ device: 'fm3', availability: 'unknown', semantic: 'model 0x7F -> ACK code 0; 0x11 is the only served model; a foreign model -> ACK code 3 and stop (model gate, not an op)' }),
      Object.freeze({ device: 'fm9', availability: 'unknown', semantic: 'model echo (D); foreign-model behaviour unobserved' }),
      Object.freeze({ device: 'axe-fx-iii', availability: 'unknown', semantic: 'Documented only; no error frame exists on disk, so a foreign-model path is unknown' }),
      Object.freeze({ device: 'am4', availability: 'unknown', semantic: 'model 0x7F takes the any-model path 0x7FFE3188; any other wrong model is REJECTED at 0x7FFE31F4/0x7FFE3200' }),
      Object.freeze({ device: 'vp4', availability: 'unknown', semantic: 'model 0x7F -> ACK BEFORE the model gate; 0x00 with model 0x14 -> error 5; a foreign model is SILENTLY DROPPED' }),
    ]),
  }),
  Object.freeze({
    id: 'parameter-plane-0x01',
    number: '0x01',
    namespace: 'external_top',
    func: 0x01,
    registryKey: 'func:0x01',
    source: 'ARCHITECTURE §7.2 row 0x01 + §4 (AM4 plane)',
    devices: Object.freeze([
      Object.freeze({ device: 'fm3', availability: 'supported', semantic: 'sub-op namespace (58-entry registry); value = f32 across 5 septets' }),
      Object.freeze({ device: 'fm9', availability: 'supported', semantic: 'only 0x1C and 0x1F are device-answered; 16 more are editor-claimed' }),
      Object.freeze({ device: 'axe-fx-iii', availability: 'supported', semantic: '0x1C and 0x1F device-answered; the rest discovery-blocked' }),
      Object.freeze({ device: 'am4', availability: 'supported', semantic: 'five fixed 14-bit fields including action; pidLow IS the block type; NO sub-op' }),
      Object.freeze({ device: 'vp4', availability: 'supported', semantic: 'five fixed fields; len == 0 selects READ, len != 0 selects WRITE' }),
    ]),
  }),
  Object.freeze({
    id: 'block-dump-0x1f',
    number: '0x1F',
    namespace: 'external_top',
    func: 0x1f,
    registryKey: 'func:0x1F',
    source: 'ARCHITECTURE §7.2 row 0x1F; P-FM9 catalogue correction #1',
    devices: Object.freeze([
      Object.freeze({ device: 'fm3', availability: 'supported', semantic: 'top-level block bulk dump -> 0x74/0x75/0x76' }),
      Object.freeze({ device: 'fm9', availability: 'confirmed-unsupported', semantic: 'NOT supported top-level; the bulk read is fn-1 sub 0x1F (6,928 observed)' }),
      Object.freeze({ device: 'axe-fx-iii', availability: 'unknown', semantic: 'Documented; top-level reachability never exercised' }),
      Object.freeze({ device: 'am4', availability: 'unknown', semantic: 'live as a top-level slot in the 127-entry table; payload semantics undecoded' }),
      Object.freeze({ device: 'vp4', availability: 'unknown', semantic: 'live as a top-level slot in the 127-entry table; payload semantics undecoded' }),
    ]),
  }),
  Object.freeze({
    id: 'connector-meter-0x4c',
    number: '0x4C',
    namespace: 'func1_sub',
    func: 0x01,
    sub: 0x4c,
    registryKey: 'func:0x01/sub:0x4C',
    source: 'ARCHITECTURE §7.2 row 0x4C; DP §2.7/§3.7',
    devices: Object.freeze([
      Object.freeze({ device: 'fm3', availability: 'supported', semantic: 'connector meters: 16 f32 words (physical; present-validated on fw 13.00-beta-3)', note: 'reconciled in package 19: telemetry.ops says present-validated, so availability now records it (was the C10/C16 gap)' }),
      Object.freeze({ device: 'fm9', availability: 'unknown', semantic: 'NO evidence (DP §3.7)' }),
      Object.freeze({ device: 'axe-fx-iii', availability: 'unknown', semantic: 'editor candidate only; never captured' }),
      Object.freeze({ device: 'am4', availability: 'unknown', semantic: 'not in the live function set' }),
      Object.freeze({ device: 'vp4', availability: 'unknown', semantic: 'not in the live function set' }),
    ]),
  }),
  Object.freeze({
    id: 'chunk-upload-5d',
    number: '0x5D/5E/5F',
    namespace: 'external_top',
    func: 0x5d,
    registryKey: 'func:0x5D',
    source: 'ARCHITECTURE §7.2 row 0x5D/5E/5F; P-VP4 §4/§9',
    devices: Object.freeze([
      Object.freeze({ device: 'fm3', availability: 'supported', semantic: 'chunk upload A (begin/block/end); evidenced by the transfer profile triad 5D/5E/5F', note: 'reconciled in package 19: the triad is in DeviceProfile.transfer and the availability table now records the three funcs' }),
      Object.freeze({ device: 'fm9', availability: 'unknown', semantic: 'discovery-blocked: the top-level table is not found' }),
      Object.freeze({ device: 'axe-fx-iii', availability: 'unknown', semantic: 'DynaCab pack (container-verified); the triad family is evidenced, not the top-level func' }),
      Object.freeze({ device: 'am4', availability: 'supported', semantic: 'live, generic transfer triad 5D/5E/5F' }),
      Object.freeze({ device: 'vp4', availability: 'confirmed-unsupported', semantic: 'ABSENT — the slot is the error-5 default; 0x60/0x61/0x62 replaces it' }),
    ]),
  }),
  Object.freeze({
    id: 'chunk-transfer-60',
    number: '0x60/61/62',
    namespace: 'external_top',
    func: 0x60,
    registryKey: 'func:0x60',
    source: 'ARCHITECTURE §7.2 row 0x60/61/62; P-VP4 §6',
    devices: Object.freeze([
      Object.freeze({ device: 'fm3', availability: 'unknown', semantic: 'error 5: absent from the fw13 table (build-scoped, registry has no entry)' }),
      Object.freeze({ device: 'fm9', availability: 'unknown', semantic: 'unknown (no top-level table)' }),
      Object.freeze({ device: 'axe-fx-iii', availability: 'unknown', semantic: 'not observed' }),
      Object.freeze({ device: 'am4', availability: 'supported', semantic: 'live, generic transfer triad 60/61/62' }),
      Object.freeze({ device: 'vp4', availability: 'supported', semantic: 'live — the 4th triad and the FIRST triad on VP4' }),
    ]),
  }),
  Object.freeze({
    id: 'fullres-67-69',
    number: '0x67/68/69',
    namespace: 'external_top',
    func: 0x67,
    registryKey: 'func:0x67',
    source: 'ARCHITECTURE §7.2 row 0x67/68/69',
    devices: Object.freeze([
      Object.freeze({ device: 'fm3', availability: 'confirmed-unsupported', semantic: 'absent from the fw13 127-entry table (error 5)' }),
      Object.freeze({ device: 'fm9', availability: 'supported', semantic: 'LIVE (FullRes family) — the SPEC-v2 coverage universe does not enumerate the group', note: 'reconciled in package 19: ARCHITECTURE §7.2 says the FM9 FullRes family is live, so availability records supported (was an unassessed gap)' }),
      Object.freeze({ device: 'axe-fx-iii', availability: 'unknown', semantic: 'LIVE (USB firmware family) — not assessed in the registry' }),
      Object.freeze({ device: 'am4', availability: 'unknown', semantic: 'not in the live set' }),
      Object.freeze({ device: 'vp4', availability: 'unknown', semantic: 'not in the live set' }),
    ]),
  }),
  Object.freeze({
    id: 'pre-table-6d',
    number: '0x6D/6E/6F',
    namespace: 'external_top',
    func: 0x6d,
    registryKey: 'func:0x6D',
    source: 'ARCHITECTURE §7.2 row 0x6D/6E/6F; P-VP4 §2 step 4; P-AM4 §2',
    devices: Object.freeze([
      Object.freeze({ device: 'fm3', availability: 'unknown', semantic: 'PRE-TABLE SILENT DROP when len > 5 (before checksum validation); no availability entry' }),
      Object.freeze({ device: 'fm9', availability: 'unknown', semantic: 'unknown' }),
      Object.freeze({ device: 'axe-fx-iii', availability: 'unknown', semantic: 'USB firmware family' }),
      Object.freeze({ device: 'am4', availability: 'confirmed-unsupported', semantic: 'EXPLICIT REJECT with a numeric status before dispatch (0x7FFE3C1C path)' }),
      Object.freeze({ device: 'vp4', availability: 'confirmed-unsupported', semantic: 'pre-table silent drop (byte-identical FM3 guard, unreachable by any frame)' }),
    ]),
  }),
  Object.freeze({
    id: 'definition-record-0x1c',
    number: '0x1C',
    namespace: 'external_top',
    func: 0x1c,
    registryKey: 'func:0x1C',
    source: 'ARCHITECTURE §7.2 row 0x1C (top) vs fn-1 sub 0x1C',
    devices: Object.freeze([
      Object.freeze({ device: 'fm3', availability: 'unknown', semantic: 'top-level 0x1C is absent -> error 5; the fn-1 sub 0x1C definition record is a different op' }),
      Object.freeze({ device: 'fm9', availability: 'unknown', semantic: 'top-level unknown; fn-1 sub 0x1C is the parameter-definition read' }),
      Object.freeze({ device: 'axe-fx-iii', availability: 'unknown', semantic: 'top-level 0x1C is an editor 1.15.04 addition, unclassified' }),
      Object.freeze({ device: 'am4', availability: 'unknown', semantic: 'not live; the third fn-1 field is `action`, not a sub-op' }),
      Object.freeze({ device: 'vp4', availability: 'unknown', semantic: 'not live; the third fn-1 field is `field3`, not a sub-op' }),
    ]),
  }),
]);
