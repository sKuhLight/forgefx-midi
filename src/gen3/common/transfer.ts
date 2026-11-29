/**
 * Gen-3 **transport-independent transfer STATE MACHINE** — `begin -> chunk* ->
 * commit` for the restore and upload families, plus their offline DRY-RUN
 * frame planners.
 *
 * Contract source: `gen3-protocol-spec.json` v2.0.0 (`func:0x51..0x53`,
 * `0x74..0x79`, `0x7A..0x7C`, `0x5D..0x5F`, `0x6A..0x6C`, `0x71..0x73`,
 * `0x7D..0x7F`), the storage format dossier (`storage/STORAGE-PROTOCOLS.md`,
 * `storage/formats/01..08`) and the codec contracts (`storage/codec-contracts.md`).
 *
 * THE HARD BOUNDARY
 * -----------------
 * This module never opens a serial port, a socket or a MIDI handle. The caller
 * injects a `TransferTransport` (`send` + `onReply`); the library only builds
 * bytes, parses the `0x64` ack and decides what to do next. It has no default
 * transport, no auto-connect and no timer of its own. Replaying a restore group
 * at a device is a write; every plan that can reach a device carries the
 * catalogue's `device_execution: requires-operator-authorization` and the runner
 * refuses a destructive commit unless the caller passes an explicit
 * `TransferAuthorization`.
 *
 * THE WIRE SHAPE IS A DEVICE FACT (W-CORE C5)
 * -------------------------------------------
 * One state machine, instantiated by parameters from
 * `deviceProfile(modelByte).transfer`:
 *
 *   parameter                 source            FM3        AM4 / VP4
 *   triads (begin/block/end)  profile.triads    5D/6A/71/7D  5D+60+6A+71+7D / 60+6A+71+7D
 *   blockSeptets              profile           640 (P650)  480 (P490)
 *   headerPayloadSeptets      profile           8           5
 *   countUnit                 profile           words       bytes
 *   integrity                 profile           crc32       none identified
 *   maxBytes                  profile           null        0x4000 (VP4)
 *
 * There is no per-device triad literal in this file: `transferTriadOf()` and
 * `resolveTransferTriad()` read the registry, and a triad the build proves absent
 * (VP4 `0x5D/0x5E/0x5F` is the error-5 default) is refused rather than inherited.
 * The FM3 output is byte-identical: every byte-identity fixture of package 11
 * still round-trips, and the deterministic preset plan is pinned by hash.
 *
 * WHAT IS EXECUTABLE VS WHAT IS ONLY PLANNED
 * ------------------------------------------
 * `executable` is this campaign's evidence gate; `deviceExecution` is the
 * catalogue's authorization class. They are deliberately independent:
 *
 *   family                    plan  executable  deviceExecution
 *   preset restore 0x77-79     yes   FM3 only    requires-operator-authorization
 *   system restore 0x51-53     yes   FM3 only    requires-operator-authorization
 *   block restore  0x74-76     yes   no          requires-operator-authorization
 *   user cab       0x7A-7C     yes   no          requires-operator-authorization
 *   upload 0x5D-0x5F           yes   no          requires-operator-authorization
 *   upload 0x6A-0x6C           yes   no          requires-operator-authorization
 *   upload 0x71-0x73           yes   no          requires-operator-authorization
 *   firmware 0x7D-0x7F         no    no          blocked
 *
 * - FM9 / Axe-Fx III restore plans are `gated-unqualified`: the `0x64` model
 *   byte on those builds is UNKNOWN (D-23), so no automatic ack correlation is
 *   claimed. Their plans can be inspected but not executed.
 * - AM4 / VP4 transfer plans (`buildTriadTransferPlan`) are emitted from the
 *   profile triad and stay `gated-unqualified`: AM4's carrying ack frame is not
 *   observed (numeric status only) and VP4's is PARTIAL, and neither commit
 *   finalisation is decoded. Every payload is caller-supplied.
 * - The user-cab device restore keeps the package-7 `USER_CAB_DEVICE_RESTORE_GATE`
 *   (`0x7C` commits; `0xA0` bodies are ciphertext; `cursor != total` is a
 *   silent non-commit). Dry-run only.
 * - The block-page family's broadcast head shape is reconciled (12 bytes, D-09),
 *   but its restore BEGIN (`page`/`count`) has unpinned field semantics and no
 *   fixture; the upload families have unresolved begin/commit fields. Dry-run only.
 * - Firmware is never built: `GEN3_TRANSFER_FIRMWARE_GATE` is a denylist marker.
 *
 * SESSION DISCIPLINE (what the runner enforces)
 * --------------------------------------------
 * - one request in flight: send one frame, await one ack;
 * - a `0x64` frame with code 0 after the SAME function byte is the only success
 *   signal; a non-zero code terminates the transfer and is never retried;
 * - a missing ack is reported as `timeout` with `possibleWedge: true` — the
 *   device may still be in state 1 (active), which blocks the next begin; the
 *   engine does NOT retry and does NOT resume;
 * - an abort mid-stream reports `aborted` with `possibleWedge: true`;
 * - a reply that does not echo the step's function is `unexpected-reply`
 *   (out-of-order), not a success and not a retry;
 * - `cursor == total` / state 3 completion is checked through the read-only
 *   `0x69..0x6D` session peeks when the caller supplies `verifyCompletion`.
 *   Without that probe the run is `completed` but `silentNonCommitRisk: true`
 *   (U1 8.5: `cursor != total` on end is a silent non-commit).
 *
 * SIZE / BOUNDS GUARD
 * -------------------
 * Every plan is validated before a single frame exists: the 14-bit chunk
 * element count (max 16,383), the declared total matching the sum of chunk
 * counts, the frame count bound and the 16 MiB staging cap. `maxStagingBytes`
 * may be lowered by a caller (tests use it to prove the guard).
 *
 * DRY-RUN
 * -------
 * `build*Plan()` is the dry-run: it produces the complete ordered frame plan
 * (`steps`, `groupBytes`) without a transport. For a parsed device dump the
 * plan is byte-identical to the dump group — the tests prove this on the real
 * preset bank, the system+GB+FC backup and the user-cab bank fixtures.
 *
 * Pure code, browser-safe, transport-independent.
 */
import { fractalChecksum } from '../../shared/checksum.js';
import { decode14, packValue16 } from '../../shared/septet16.js';
import {
  encodeLargeRecordChunkPayload,
  encodeLargeRecordFooterPayload,
  xor32Words,
} from '../../shared/largeRecord.js';
import { deviceProfile, DEVICE_PROFILES, DEVICE_SLUGS } from '../../core/protocol/registry/index.js';
import type {
  DeviceSlug,
  EvidenceClass,
  TransferProfile,
  TransferTriadProfile,
} from '../../core/protocol/registry/index.js';
import { parseGen3Ack, GEN3_ACK_MODEL } from './ack.js';
import type { Gen3Ack } from './ack.js';
import {
  buildTransferSessionAuxRead,
  buildTransferSessionCursorRead,
  buildTransferSessionModeRead,
  buildTransferSessionStateRead,
  buildTransferSessionTotalRead,
  GEN3_TRANSFER_SESSION_STATES,
  SUB_TRANSFER_SESSION_AUX_READ,
  SUB_TRANSFER_SESSION_CURSOR_READ,
  SUB_TRANSFER_SESSION_MODE_READ,
  SUB_TRANSFER_SESSION_STATE_READ,
  SUB_TRANSFER_SESSION_TOTAL_READ,
} from './transferSession.js';
import { MODEL_AXE_FX_III, MODEL_FM3, MODEL_FM9 } from './telemetry.js';
import type { Gen3Evidence } from './telemetry.js';
import { assertTransferPlaneModel } from './plane.js';

/* ------------------------------------------------------------------------- *
 * Transfer profile — the ONE parameter source (W-CORE C5)
 * ------------------------------------------------------------------------- */

/**
 * The device transfer profile, straight from the capability registry (W-CORE
 * C1/C5). The engine never holds a per-device triad: every begin/block/end, the
 * block size in septets, the header payload width, the count unit and the
 * integrity rule come from here.
 *
 * THROWS `UnsupportedModelError` for a model the registry does not cover — there
 * is no FM3 fallback.
 */
export function transferProfileOf(modelId: number): TransferProfile {
  if (typeof modelId !== 'number' || !Number.isInteger(modelId)) {
    throw new Error(
      `transferProfileOf: a model byte is REQUIRED (got ${String(modelId)}) — the transfer profile ` +
        'is a device fact, never a default (W-CORE C1/C5).',
    );
  }
  return deviceProfile(modelId).transfer;
}

/** One profile-sourced triad, flattened for the plan shape view. */
export interface TransferPlanShapeTriad {
  readonly id: string;
  readonly payloadKind: string;
  readonly begin: number;
  readonly block: number;
  readonly end: number;
}

/**
 * The C5 transfer-plan parameters, resolved for one device + family. This is the
 * `TransferPlan` header from the de-hardcoding brief:
 *
 *   kind = the family id · triads = the device's triads · blockSeptets ·
 *   headerPayloadSeptets · countUnit · integrity · maxBytes
 */
export interface TransferPlanShape {
  readonly modelId: number;
  readonly kind: TransferFamilyId;
  readonly containerProfile: TransferProfile['containerProfile'];
  readonly triads: readonly TransferPlanShapeTriad[];
  readonly blockSeptets: number | null;
  readonly headerPayloadSeptets: number | null;
  readonly countUnit: 'words' | 'bytes' | null;
  readonly integrity: 'crc32' | 'none-identified' | null;
  readonly maxBytes: number | null;
  readonly evidence: EvidenceClass;
}

/** Flatten the registry triads into the plan-shape view (chunk + restore). */
function planShapeTriads(profile: TransferProfile): readonly TransferPlanShapeTriad[] {
  return Object.freeze(
    [...profile.triads, ...profile.restoreFamilies].map((triad) =>
      Object.freeze({
        id: triad.id,
        payloadKind: triad.payloadKind,
        begin: triad.begin,
        block: triad.block,
        end: triad.end,
      }),
    ),
  );
}

/** The C5 parameter view for one device and family. */
export function transferPlanShape(modelId: number, kind: TransferFamilyId): TransferPlanShape {
  const profile = transferProfileOf(modelId);
  return Object.freeze({
    modelId,
    kind,
    containerProfile: profile.containerProfile,
    triads: planShapeTriads(profile),
    blockSeptets: profile.blockSeptets.v,
    headerPayloadSeptets: profile.headerPayloadSeptets.v,
    countUnit: profile.countUnit.v,
    integrity: profile.integrity.v,
    maxBytes: profile.maxBytes.v,
    evidence: profile.evidence.e,
  });
}

/**
 * The container's declared-count law, exercised both ways: P650 counts u16
 * WORDS (FM3/FM9) and P490 counts raw BYTES (III/AM4/VP4). `null` when the count
 * unit is not established — the caller must then supply the staged size itself
 * rather than let the engine guess.
 */
export function stagedBytesForCountUnit(modelId: number, declaredElements: number): number | null {
  if (!Number.isInteger(declaredElements) || declaredElements < 0) {
    throw new Error(`stagedBytesForCountUnit: declared count ${declaredElements} is not a natural number`);
  }
  const { countUnit } = transferProfileOf(modelId);
  if (countUnit.v === 'words') return declaredElements * 2;
  if (countUnit.v === 'bytes') return declaredElements;
  return null;
}

/* ------------------------------------------------------------------------- *
 * Constants
 * ------------------------------------------------------------------------- */

/** Top-level functions of every transfer family this module knows about. */
export interface Gen3TransferFuncs {
  readonly begin: number;
  readonly chunk: number;
  readonly commit: number;
}

export type TransferElementUnit = 'u16' | 'u32' | 'byte' | 'unknown';

/** The 14-bit element-count prefix can address at most 16,383 elements. */
export const GEN3_TRANSFER_MAX_CHUNK_ELEMENTS = 0x3fff;
/** The catalogue's staging-buffer cap (`0xC45F2544`, 16 MiB). */
export const GEN3_TRANSFER_STAGING_LIMIT_BYTES = 16 * 1024 * 1024;
/** Default reply timeout (spec `transport.session.timeout_ms`). */
export const GEN3_TRANSFER_DEFAULT_TIMEOUT_MS = 3000;
/** Minimum pacing between requests (spec `transport.session.pacing_ms`). */
export const GEN3_TRANSFER_PACING_MS = 3;
/** Hard frame bound; the 16 MiB staging cap is the real limit for byte chunks. */
export const GEN3_TRANSFER_MAX_FRAMES = 40_000;

/**
 * Commit functions that overwrite device storage or flash — the END func of every
 * triad the five profiles list. Derived, never a literal list: a device that adds
 * a triad (AM4 `0x60/0x61/0x62`, VP4 `0x62`) contributes its own commit.
 */
function collectDestructiveTransferFunctions(): readonly number[] {
  const found = new Set<number>();
  for (const slug of DEVICE_SLUGS as readonly DeviceSlug[]) {
    const transfer = DEVICE_PROFILES[slug].transfer;
    for (const triad of [...transfer.restoreFamilies, ...transfer.triads]) found.add(triad.end);
  }
  return Object.freeze([...found].sort((a, b) => a - b));
}

export const GEN3_TRANSFER_DESTRUCTIVE_FUNCTIONS: readonly number[] =
  collectDestructiveTransferFunctions();

/** True when `func` is a COMMIT that overwrites device state. */
export function isDestructiveTransferFunction(func: number): boolean {
  return GEN3_TRANSFER_DESTRUCTIVE_FUNCTIONS.includes(func);
}

/* ------------------------------------------------------------------------- *
 * Family descriptors
 * ------------------------------------------------------------------------- */

export type TransferFamilyId =
  | 'preset-restore'
  | 'system-restore'
  | 'block-restore'
  | 'user-cab-restore'
  | 'upload-5d'
  | 'upload-60'
  | 'upload-6a'
  | 'upload-71'
  | 'firmware';

/** The catalogue's authorization class for device execution. */
export type TransferDeviceExecution =
  | 'requires-operator-authorization'
  | 'gated-unqualified'
  | 'blocked';

/** Which profile list a family's triad comes from (C5: chunk plane vs restore plane). */
export type TransferTriadGroup = 'chunk' | 'restore';

/** A family's triad identity — resolved against the device profile at plan time. */
export interface TransferTriadRef {
  readonly group: TransferTriadGroup;
  readonly id: string;
}

/** One transfer family, as catalogued. The triad itself is per-device data. */
export interface Gen3TransferFamily {
  readonly id: TransferFamilyId;
  readonly label: string;
  readonly triad: TransferTriadRef;
  readonly elementUnit: TransferElementUnit;
  /** Element count observed in a canonical full chunk. */
  readonly canonicalChunkElements: number;
  /** Models the container is documented for. */
  readonly supportedModels: readonly number[];
  /** Models with an offline-validated container or a settled ack model. */
  readonly qualifiedModels: readonly number[];
  readonly evidence: Gen3Evidence;
  readonly destructiveCommit: boolean;
  readonly deviceExecution: TransferDeviceExecution;
  readonly unknowns: readonly string[];
}

const ALL_MODELS: readonly number[] = Object.freeze([MODEL_AXE_FX_III, MODEL_FM3, MODEL_FM9]);

/** Every family, keyed by its logical id. */
export const GEN3_TRANSFER_FAMILIES: readonly Gen3TransferFamily[] = Object.freeze([
  Object.freeze({
    id: 'preset-restore',
    label: 'Preset slot / edit-buffer restore (0x77/0x78/0x79)',
    triad: Object.freeze({ group: 'restore', id: 'preset' }),
    elementUnit: 'u16',
    canonicalChunkElements: 1024,
    supportedModels: ALL_MODELS,
    qualifiedModels: Object.freeze([MODEL_FM3]),
    evidence: 'offline-validated',
    destructiveCommit: true,
    deviceExecution: 'requires-operator-authorization',
    unknowns: Object.freeze([
      'no host->device write-back was ever captured (M-19)',
      'the 21-bit begin size field unit is prose-ambiguous (words proven by the fixture)',
      'the 0x79 short-stream result is UNRECONCILED (error 0x12 vs silent non-commit)',
    ]),
  }),
  Object.freeze({
    id: 'system-restore',
    label: 'System + global blocks + FC restore (0x51/0x52/0x53)',
    triad: Object.freeze({ group: 'restore', id: 'system' }),
    elementUnit: 'u16',
    canonicalChunkElements: 1024,
    supportedModels: Object.freeze([MODEL_FM3]),
    qualifiedModels: Object.freeze([MODEL_FM3]),
    evidence: 'offline-validated',
    destructiveCommit: true,
    deviceExecution: 'requires-operator-authorization',
    unknowns: Object.freeze([
      'the replayed image interior (system/global/FC role split) is unresolved',
      'no host->device write receipt exists',
    ]),
  }),
  Object.freeze({
    id: 'block-restore',
    label: 'Block page restore (0x74/0x75/0x76)',
    triad: Object.freeze({ group: 'restore', id: 'block' }),
    elementUnit: 'u16',
    canonicalChunkElements: 256,
    supportedModels: ALL_MODELS,
    qualifiedModels: Object.freeze([]),
    evidence: 'statically-identified',
    destructiveCommit: true,
    deviceExecution: 'requires-operator-authorization',
    unknowns: Object.freeze([
      'D-09 broadcast head shape is reconciled (12-byte capture form, no flag byte); the restore begin below is a different 0x74 use',
      'the restore 0x74 `page` field is not pinned to the dump head fields',
      'no .syx block-dump fixture exists',
    ]),
  }),
  Object.freeze({
    id: 'user-cab-restore',
    label: 'User CAB / IR restore (0x7A/0x7B/0x7C)',
    triad: Object.freeze({ group: 'restore', id: 'user-cab' }),
    elementUnit: 'u32',
    canonicalChunkElements: 256,
    supportedModels: Object.freeze([MODEL_FM3]),
    qualifiedModels: Object.freeze([MODEL_FM3]),
    evidence: 'offline-validated',
    destructiveCommit: true,
    deviceExecution: 'requires-operator-authorization',
    unknowns: Object.freeze([
      'USER_CAB_DEVICE_RESTORE_GATE: 0x7C commits an irreversible slot overwrite',
      'ST-08: the XTEA mode/key is host-side and a successful transfer is not proof of a correct IR',
      'the 0xA0 body stays opaque ciphertext',
    ]),
  }),
  Object.freeze({
    id: 'upload-5d',
    label: 'Chunked upload 0x5D/0x5E/0x5F (packed 480-byte mode)',
    triad: Object.freeze({ group: 'chunk', id: '5d' }),
    elementUnit: 'byte',
    canonicalChunkElements: 480,
    supportedModels: Object.freeze([MODEL_FM3]),
    qualifiedModels: Object.freeze([]),
    evidence: 'statically-identified',
    destructiveCommit: true,
    deviceExecution: 'requires-operator-authorization',
    unknowns: Object.freeze([
      'begin body byte 0 meaning is unresolved',
      'the END commits to whatever the session mode selects',
      'the DynaCab fixture validates the envelope only, not the inner payload',
    ]),
  }),
  Object.freeze({
    id: 'upload-60',
    label: 'Chunked transfer 0x60/0x61/0x62 (AM4 second triad / VP4 first triad)',
    triad: Object.freeze({ group: 'chunk', id: '60' }),
    elementUnit: 'unknown',
    canonicalChunkElements: 420,
    supportedModels: Object.freeze([0x15, 0x14]),
    qualifiedModels: Object.freeze([]),
    evidence: 'statically-identified',
    destructiveCommit: true,
    deviceExecution: 'gated-unqualified',
    unknowns: Object.freeze([
      'payload element unit and field map are not decoded on either device',
      'the commit finalisation (end handler body) is not decoded',
      'no write receipt exists',
    ]),
  }),
  Object.freeze({
    id: 'upload-6a',
    label: 'Chunked upload 0x6A/0x6B/0x6C (u32 word mode)',
    triad: Object.freeze({ group: 'chunk', id: '6a' }),
    elementUnit: 'u32',
    canonicalChunkElements: 256,
    supportedModels: Object.freeze([MODEL_FM3]),
    qualifiedModels: Object.freeze([]),
    evidence: 'statically-identified',
    destructiveCommit: true,
    deviceExecution: 'requires-operator-authorization',
    unknowns: Object.freeze([
      'begin bytes buf[6], buf[7], buf[9] are unassigned',
      'the target is selected by the session mode',
      'the exact payload field map is unrecovered',
    ]),
  }),
  Object.freeze({
    id: 'upload-71',
    label: 'Chunked upload 0x71/0x72/0x73 (u32 word mode)',
    triad: Object.freeze({ group: 'chunk', id: '71' }),
    elementUnit: 'u32',
    canonicalChunkElements: 256,
    supportedModels: Object.freeze([MODEL_FM3]),
    qualifiedModels: Object.freeze([]),
    evidence: 'statically-identified',
    destructiveCommit: true,
    deviceExecution: 'requires-operator-authorization',
    unknowns: Object.freeze([
      'begin bytes buf[6], buf[7], buf[9] are unassigned',
      'the target is selected by the session mode',
      'the exact payload field map is unrecovered',
    ]),
  }),
  Object.freeze({
    id: 'firmware',
    label: 'Firmware image transfer (0x7D/0x7E/0x7F) — NEVER BUILT',
    triad: Object.freeze({ group: 'chunk', id: '7d' }),
    elementUnit: 'u32',
    canonicalChunkElements: 128,
    supportedModels: Object.freeze([MODEL_FM3]),
    qualifiedModels: Object.freeze([]),
    evidence: 'blocked',
    destructiveCommit: true,
    deviceExecution: 'blocked',
    unknowns: Object.freeze([
      'flash-destructive and no readback command',
      'the mode byte selects an unknown commit path',
    ]),
  }),
]);

/** Resolve a family descriptor by id. */
export function gen3TransferFamily(id: TransferFamilyId): Gen3TransferFamily {
  const family = GEN3_TRANSFER_FAMILIES.find((entry) => entry.id === id);
  if (family === undefined) throw new Error(`gen3TransferFamily: unknown family ${id}`);
  return family;
}

/**
 * The triad a family uses ON THIS DEVICE, resolved from the registry profile.
 *
 * A device that does not list the triad THROWS — a missing `0x5D/0x5E/0x5F` on
 * the VP4 is never filled in from the FM3 (`absentTriads` carries the basis).
 */
export function transferTriadOf(modelId: number, familyId: TransferFamilyId): TransferTriadProfile {
  const family = gen3TransferFamily(familyId);
  const profile = transferProfileOf(modelId);
  const list = family.triad.group === 'chunk' ? profile.triads : profile.restoreFamilies;
  const found = list.find((triad) => triad.id === family.triad.id);
  if (found !== undefined) return found;

  const hexModel = '0x' + (modelId & 0xff).toString(16).padStart(2, '0');
  const begin = /^[0-9a-f]{2}$/i.test(family.triad.id) ? Number.parseInt(family.triad.id, 16) : null;
  const absent = begin === null ? undefined : profile.absentTriads.find((entry) => entry.begin === begin);
  throw new Error(
    `${familyId}: the ${family.triad.group === 'chunk' ? 'transfer' : 'restore'} triad ` +
      `"${family.triad.id}" is not evidenced on model ${hexModel}` +
      (absent !== undefined
        ? ` — ${absent.basis}`
        : ` (the ${hexModel} profile lists: ${
            list.map((triad) => triad.id).join(', ') || 'none'
          })`),
  );
}

/** The engine's `{begin, chunk, commit}` view of a resolved profile triad. */
export function resolveTransferTriad(modelId: number, familyId: TransferFamilyId): Gen3TransferFuncs {
  const triad = transferTriadOf(modelId, familyId);
  return Object.freeze({ begin: triad.begin, chunk: triad.block, commit: triad.end });
}

/**
 * Firmware is deliberately absent from the builder surface. This marker exists
 * so a consumer can present the gate without importing a builder that does not
 * exist.
 */
export const GEN3_TRANSFER_FIRMWARE_GATE = Object.freeze({
  triad: Object.freeze({ group: 'chunk', id: '7d' }),
  implemented: false as const,
  deviceExecution: 'blocked' as const,
  reason:
    '0x7D/0x7E/0x7F commits SPI-NOR flash; there is no readback command and no safe pre-state. ' +
    'The library exposes only the denylist marker.',
  requirements: Object.freeze([
    'never (deliberate policy denylist)',
    'a vendor recovery path outside this library if a unit is ever bricked',
  ]),
});

/* ------------------------------------------------------------------------- *
 * Primitives: septets, frames, payloads
 * ------------------------------------------------------------------------- */

function assertUint(value: number, max: number, what: string): void {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new Error(`${what}: ${value} is out of range (0..${max})`);
  }
}

/** Encode `value` as `count` LSB-first 7-bit septets (up to 28 bits). */
export function encodeTransferSeptets(value: number, count: number): number[] {
  if (!Number.isInteger(count) || count < 1 || count > 4) {
    throw new Error(`encodeTransferSeptets: septet count ${count} is not 1..4`);
  }
  const max = 2 ** (7 * count) - 1;
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new Error(`encodeTransferSeptets: ${value} does not fit ${count} septets`);
  }
  const out: number[] = [];
  let rest = value;
  for (let i = 0; i < count; i++) {
    out.push(rest % 128);
    rest = Math.floor(rest / 128);
  }
  return out;
}

/** Decode `count` LSB-first 7-bit septets. */
export function decodeTransferSeptets(payload: ArrayLike<number>, count: number): number {
  let value = 0;
  let scale = 1;
  for (let i = 0; i < count; i++) {
    const byte = payload[i] ?? 0;
    if (byte > 0x7f) throw new Error(`decodeTransferSeptets: septet ${i} is not 7-bit`);
    value += byte * scale;
    scale *= 128;
  }
  return value;
}

/** Build one complete `F0 00 01 74 <model> <func> <payload> <xor7> F7` frame. */
export function buildTransferFrame(
  modelId: number,
  func: number,
  payload: Uint8Array,
): Uint8Array {
  assertUint(modelId, 0x7f, 'buildTransferFrame model');
  // The transfer plane is genuinely shared by all five devices (envelope + the
  // ⟨x⟩D/⟨x⟩E/⟨x⟩F triad idiom), AM4 included — unlike the fn-1 parameter plane,
  // which AM4 does NOT share (W-CORE C7; assertGen3ParameterPlane).
  assertTransferPlaneModel(modelId, 'buildTransferFrame');
  assertUint(func, 0x7f, 'buildTransferFrame func');
  for (let i = 0; i < payload.length; i++) {
    if (payload[i] > 0x7f) {
      throw new Error(`buildTransferFrame: payload byte ${i} is not 7-bit`);
    }
  }
  const out = new Uint8Array(8 + payload.length);
  out[0] = 0xf0;
  out[1] = 0x00;
  out[2] = 0x01;
  out[3] = 0x74;
  out[4] = modelId;
  out[5] = func;
  out.set(payload, 6);
  let acc = 0;
  for (let i = 0; i < 6 + payload.length; i++) acc ^= out[i];
  out[6 + payload.length] = acc & 0x7f;
  out[7 + payload.length] = 0xf7;
  return out;
}

function assertChunkCount(count: number, what: string): void {
  if (!Number.isInteger(count) || count < 1 || count > GEN3_TRANSFER_MAX_CHUNK_ELEMENTS) {
    throw new Error(
      `${what}: ${count} elements do not fit the 14-bit chunk prefix ` +
        `(1..${GEN3_TRANSFER_MAX_CHUNK_ELEMENTS})`,
    );
  }
}

/** `0x52`/`0x78`/`0x75` chunk payload: `count:2x7 LE | count × u16:3x7`. */
export function buildU16ChunkPayload(words: ArrayLike<number>): Uint8Array {
  const count = words.length;
  assertChunkCount(count, 'buildU16ChunkPayload');
  const out = new Uint8Array(2 + count * 3);
  out[0] = count & 0x7f;
  out[1] = (count >> 7) & 0x7f;
  for (let i = 0; i < count; i++) {
    const word = words[i];
    if (!Number.isInteger(word) || word < 0 || word > 0xffff) {
      throw new Error(`buildU16ChunkPayload: word ${i} is not a uint16`);
    }
    const off = 2 + i * 3;
    out[off] = word & 0x7f;
    out[off + 1] = (word >> 7) & 0x7f;
    out[off + 2] = (word >> 14) & 0x03;
  }
  return out;
}

/** `0x7B`/`0x68`/`0x6B`/`0x72` chunk payload: `count:2x7 LE | count × u32:5x7`. */
export function buildU32ChunkPayload(words: ArrayLike<number>): Uint8Array {
  return encodeLargeRecordChunkPayload(words);
}

/** `0x5E` packed chunk payload: `count:2x7 LE | count packed bytes`. */
export function buildByteChunkPayload(bytes: Uint8Array): Uint8Array {
  const count = bytes.length;
  assertChunkCount(count, 'buildByteChunkPayload');
  const out = new Uint8Array(2 + count);
  out[0] = count & 0x7f;
  out[1] = (count >> 7) & 0x7f;
  for (let i = 0; i < count; i++) {
    const byte = bytes[i];
    if (byte > 0x7f) throw new Error(`buildByteChunkPayload: byte ${i} is not 7-bit`);
    out[2 + i] = byte;
  }
  return out;
}

/** XOR16 over every little-endian u16 word, as `0x79`/`0x53`'s 3 septets. */
export function buildXor16FooterPayload(words: ArrayLike<number>): Uint8Array {
  let xor = 0;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (!Number.isInteger(word) || word < 0 || word > 0xffff) {
      throw new Error(`buildXor16FooterPayload: word ${i} is not a uint16`);
    }
    xor ^= word;
  }
  return Uint8Array.from(packValue16(xor & 0xffff));
}

/** XOR32 over every u32 word, as `0x7C`'s 5 septets. */
export function buildXor32FooterPayload(xor32: number): Uint8Array {
  return Uint8Array.from(encodeLargeRecordFooterPayload(xor32 >>> 0));
}

/**
 * `0x77` begin payload: `slotHi | slotLo | size:3x7` where the slot is MSB-first
 * (`p0*128 + p1`, `0x3FFF` = edit buffer) and the size is the raw u16 word count.
 */
export function buildPresetRestoreBeginPayload(slot: number, declaredWords: number): Uint8Array {
  assertUint(slot, 0x3fff, 'buildPresetRestoreBeginPayload slot');
  assertUint(declaredWords, 0x1f_ffff, 'buildPresetRestoreBeginPayload words');
  return Uint8Array.from([
    (slot >> 7) & 0x7f,
    slot & 0x7f,
    ...encodeTransferSeptets(declaredWords, 3),
  ]);
}

/** `0x51` begin payload: the 21-bit raw u16 word count. */
export function buildSystemRestoreBeginPayload(declaredWords: number): Uint8Array {
  assertUint(declaredWords, 0x1f_ffff, 'buildSystemRestoreBeginPayload words');
  return Uint8Array.from(encodeTransferSeptets(declaredWords, 3));
}

/** `0x74` begin payload: `page:2x7 LE | count:2x7 LE`. */
export function buildBlockRestoreBeginPayload(page: number, count: number): Uint8Array {
  assertUint(page, 0x3fff, 'buildBlockRestoreBeginPayload page');
  assertUint(count, 0x3fff, 'buildBlockRestoreBeginPayload count');
  return Uint8Array.from([page & 0x7f, (page >> 7) & 0x7f, count & 0x7f, (count >> 7) & 0x7f]);
}

/** `0x7A` begin payload: `destination:2x7 LE | totalWords:2x7 LE`. */
export function buildUserCabRestoreBeginPayload(destination: number, totalWords: number): Uint8Array {
  assertUint(destination, 0x3fff, 'buildUserCabRestoreBeginPayload destination');
  assertUint(totalWords, 0x3fff, 'buildUserCabRestoreBeginPayload totalWords');
  return Uint8Array.from([
    destination & 0x7f,
    (destination >> 7) & 0x7f,
    totalWords & 0x7f,
    (totalWords >> 7) & 0x7f,
  ]);
}

/**
 * `0x5D` begin payload: `byte0 | total:4x7` (28-bit). `byte0` is catalogued as
 * unresolved, so it must be supplied explicitly — no default is invented.
 */
export function buildPackedUploadBeginPayload(totalBytes: number, byte0: number): Uint8Array {
  assertUint(byte0, 0x7f, 'buildPackedUploadBeginPayload byte0');
  assertUint(totalBytes, 0x0fff_ffff, 'buildPackedUploadBeginPayload total');
  return Uint8Array.from([byte0, ...encodeTransferSeptets(totalBytes, 4)]);
}

/**
 * `0x6A`/`0x71` begin payload: `b6 | b7 | mode | b9 | total:2x7 LE`. The three
 * unassigned bytes are caller-supplied because the catalogue marks them
 * unresolved.
 */
export function buildWordUploadBeginPayload(
  totalWords: number,
  mode: number,
  unknowns: { readonly b6: number; readonly b7: number; readonly b9: number },
): Uint8Array {
  assertUint(totalWords, 0x3fff, 'buildWordUploadBeginPayload total');
  assertUint(mode, 0x7f, 'buildWordUploadBeginPayload mode');
  assertUint(unknowns.b6, 0x7f, 'buildWordUploadBeginPayload b6');
  assertUint(unknowns.b7, 0x7f, 'buildWordUploadBeginPayload b7');
  assertUint(unknowns.b9, 0x7f, 'buildWordUploadBeginPayload b9');
  return Uint8Array.from([
    unknowns.b6,
    unknowns.b7,
    mode,
    unknowns.b9,
    totalWords & 0x7f,
    (totalWords >> 7) & 0x7f,
  ]);
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function sliceWords<T>(items: ArrayLike<T>, start: number, end: number): T[] {
  const out: T[] = [];
  for (let i = start; i < end; i++) out.push(items[i]);
  return out;
}

/* ------------------------------------------------------------------------- *
 * Plan types
 * ------------------------------------------------------------------------- */

export type TransferStepRole = 'begin' | 'chunk' | 'commit';

export interface TransferStep {
  readonly index: number;
  readonly role: TransferStepRole;
  readonly func: number;
  readonly frame: Uint8Array;
  /** Declared element count (begin = total, chunk = this chunk, commit = null). */
  readonly elementCount: number | null;
  /** True only for a COMMIT that overwrites device state. */
  readonly destructive: boolean;
}

export interface TransferPlan {
  readonly family: TransferFamilyId;
  readonly label: string;
  readonly modelId: number;
  /** The triad on THIS device, resolved from the registry profile. */
  readonly funcs: Gen3TransferFuncs;
  readonly triad: { readonly id: string; readonly payloadKind: string };
  /** C5 parameters (block septets, header width, count unit, integrity, maxBytes). */
  readonly transfer: TransferPlanShape;
  readonly elementUnit: TransferElementUnit;
  readonly steps: readonly TransferStep[];
  readonly declaredElements: number;
  /** Raw device-side bytes this stream stages (words × unit, or packed bytes). */
  readonly stagedBytes: number;
  readonly totalBytes: number;
  /** The complete `begin + chunk* + commit` wire image (dry-run output). */
  readonly groupBytes: Uint8Array;
  readonly hasDestructiveCommit: boolean;
  readonly destructiveFunctions: readonly number[];
  readonly deviceExecution: TransferDeviceExecution;
  /** This campaign's evidence gate for `executeTransferPlan`. */
  readonly executable: boolean;
  /** True only with a hardware/complete-offline write receipt (never in this campaign). */
  readonly deviceQualified: boolean;
  readonly evidence: Gen3Evidence;
  readonly gatedReasons: readonly string[];
  readonly warnings: readonly string[];
}

/** A frame plus the role it plays, without building it (preview only). */
export interface TransferPlanPreview {
  readonly family: TransferFamilyId;
  readonly triad: string;
  readonly transfer: TransferPlanShape;
  readonly steps: readonly {
    readonly index: number;
    readonly role: TransferStepRole;
    readonly func: number;
    readonly bytes: number;
    readonly destructive: boolean;
  }[];
  readonly totalBytes: number;
  readonly stagedBytes: number;
  readonly executable: boolean;
  readonly deviceExecution: TransferDeviceExecution;
}

/** Describe a plan without exposing mutable frames. */
export function describeTransferPlan(plan: TransferPlan): TransferPlanPreview {
  return {
    family: plan.family,
    triad: plan.triad.id,
    transfer: plan.transfer,
    steps: plan.steps.map((step) => ({
      index: step.index,
      role: step.role,
      func: step.func,
      bytes: step.frame.length,
      destructive: step.destructive,
    })),
    totalBytes: plan.totalBytes,
    stagedBytes: plan.stagedBytes,
    executable: plan.executable,
    deviceExecution: plan.deviceExecution,
  };
}

/* ------------------------------------------------------------------------- *
 * Size / bounds guard and gate
 * ------------------------------------------------------------------------- */

export interface TransferSizeGuardInput {
  readonly stagedBytes: number;
  readonly chunkCount: number;
  readonly chunkElementsSum: number;
  readonly declaredElements: number;
  readonly maxChunkElements: number;
  readonly maxStagingBytes?: number;
}

/** Validate the transfer bounds. Throws before any frame is allocated. */
export function assertTransferSizeGuard(
  input: TransferSizeGuardInput,
  what = 'transfer plan',
): void {
  const maxStaging = input.maxStagingBytes ?? GEN3_TRANSFER_STAGING_LIMIT_BYTES;
  assertUint(input.stagedBytes, Number.MAX_SAFE_INTEGER, `${what} stagedBytes`);
  if (input.stagedBytes > maxStaging) {
    throw new Error(
      `${what}: ${input.stagedBytes} staged bytes exceed the ${maxStaging}-byte cap`,
    );
  }
  if (!Number.isInteger(input.chunkCount) || input.chunkCount < 1) {
    throw new Error(`${what}: chunk count ${input.chunkCount} must be at least 1`);
  }
  if (input.chunkCount > GEN3_TRANSFER_MAX_FRAMES - 2) {
    throw new Error(
      `${what}: ${input.chunkCount} chunks exceed the ${GEN3_TRANSFER_MAX_FRAMES}-frame bound`,
    );
  }
  if (!Number.isInteger(input.maxChunkElements) || input.maxChunkElements < 1) {
    throw new Error(`${what}: max chunk elements ${input.maxChunkElements} is invalid`);
  }
  if (input.maxChunkElements > GEN3_TRANSFER_MAX_CHUNK_ELEMENTS) {
    throw new Error(
      `${what}: a chunk may carry at most ${GEN3_TRANSFER_MAX_CHUNK_ELEMENTS} elements ` +
        `(14-bit prefix), got ${input.maxChunkElements}`,
    );
  }
  if (input.chunkElementsSum !== input.declaredElements) {
    throw new Error(
      `${what}: chunks declare ${input.chunkElementsSum} elements but the begin declares ` +
        `${input.declaredElements}`,
    );
  }
}

interface PlanGate {
  readonly executable: boolean;
  readonly deviceExecution: TransferDeviceExecution;
  readonly deviceQualified: boolean;
  readonly gatedReasons: readonly string[];
  readonly warnings: readonly string[];
}

function planGate(family: Gen3TransferFamily, modelId: number): PlanGate {
  const modelHex = '0x' + (modelId & 0xff).toString(16).padStart(2, '0');
  switch (family.id) {
    case 'firmware':
      return {
        executable: false,
        deviceExecution: 'blocked',
        deviceQualified: false,
        gatedReasons: [GEN3_TRANSFER_FIRMWARE_GATE.reason],
        warnings: [],
      };
    case 'user-cab-restore':
      return {
        executable: false,
        deviceExecution: 'requires-operator-authorization',
        deviceQualified: false,
        gatedReasons: [
          'USER_CAB_DEVICE_RESTORE_GATE: 0x7C commits an irreversible user-cab slot overwrite.',
          'ST-08: the XTEA mode/key is host-side; a code-0 ack is not proof of a correct IR.',
          'No hardware write receipt exists for the 0x19/0x7A live path.',
        ],
        warnings: ['The 0xA0 body stays opaque ciphertext; this planner preserves every word.'],
      };
    case 'block-restore':
      return {
        executable: false,
        deviceExecution: 'requires-operator-authorization',
        deviceQualified: false,
        gatedReasons: [
          'The 0x74 restore BEGIN (`page`/`count`) is a different operation from the device→host 0x74 broadcast head; the broadcast head shape is now reconciled at 12 bytes (D-09).',
          'The restore `page` field is not pinned; writing values against a mismatched firmware model can corrupt the page.',
          'No block-dump fixture or write receipt exists.',
        ],
        warnings: ['Frame shape is documented only; the chunk size is caller-supplied.'],
      };
    case 'upload-5d':
    case 'upload-6a':
    case 'upload-71':
      return {
        executable: false,
        deviceExecution: 'requires-operator-authorization',
        deviceQualified: false,
        gatedReasons: [
          'The upload family field map is not recovered (begin unknowns / finalization).',
          'The END handler commits to whatever the session mode selects.',
          'No write receipt exists; these families stay denylisted.',
        ],
        warnings: [
          'Preflight the 0x69-0x6D session peeks before a begin; this plan is dry-run only.',
        ],
      };
    case 'preset-restore':
    case 'system-restore': {
      const transfer = transferProfileOf(modelId);
      if (!family.qualifiedModels.includes(modelId) || transfer.ackModel.v !== 'observed') {
        return {
          executable: false,
          deviceExecution: 'gated-unqualified',
          deviceQualified: false,
          gatedReasons: [
            `D-23: the 0x64 ack model byte on model ${modelHex} is ${transfer.ackModel.v.toUpperCase()}; ` +
              'ack correlation is not qualified.',
            `Only ${family.qualifiedModels
              .map((m) => '0x' + m.toString(16))
              .join(', ')} is qualified for this family.`,
          ],
          warnings: ['The container shape is family-wide; the ack model is not.'],
        };
      }
      return {
        executable: true,
        deviceExecution: 'requires-operator-authorization',
        deviceQualified: false,
        gatedReasons: [],
        warnings: [
          'M-19: no captured host->device restore receipt exists; execution needs operator authorization and independent verification.',
        ],
      };
    }
    default:
      return {
        executable: false,
        deviceExecution: 'gated-unqualified',
        deviceQualified: false,
        gatedReasons: [`No execution gate is defined for family ${family.id}.`],
        warnings: [],
      };
  }
}

function assertSupportedModel(family: Gen3TransferFamily, modelId: number, what: string): void {
  assertUint(modelId, 0x7f, `${what} modelId`);
  if (!family.supportedModels.includes(modelId)) {
    throw new Error(
      `${what}: model 0x${modelId.toString(16)} is not documented for ${family.id} ` +
        `(supported: ${family.supportedModels.map((m) => '0x' + m.toString(16)).join(', ')})`,
    );
  }
}

interface PlanAssembly {
  readonly family: Gen3TransferFamily;
  readonly modelId: number;
  readonly beginPayload: Uint8Array;
  readonly chunks: readonly { readonly payload: Uint8Array; readonly elementCount: number }[];
  readonly commitPayload: Uint8Array;
  readonly declaredElements: number;
  readonly stagedBytes: number;
  readonly maxStagingBytes?: number;
  readonly extraWarnings?: readonly string[];
  /** Override the family gate (the generic profile-triad planner). */
  readonly gate?: PlanGate;
  /** Override the catalogued evidence class (generic profile-triad planner). */
  readonly evidence?: Gen3Evidence;
}

/**
 * The gate for a plan that is emitted straight from the device transfer profile.
 * The SHAPE is evidence-backed (shared envelope + profile triad); execution is
 * gated on the device's own ack model and commit finalisation, which are per
 * device facts — never inherited from the FM3.
 */
function profileTriadGate(profile: TransferProfile, family: Gen3TransferFamily): PlanGate {
  const ack = profile.ackModel;
  const finalization = profile.finalization;
  const reasons = [
    ack.v === 'observed'
      ? `The 0x64 ack model byte is observed on this build (${ack.src}), but the plan stays dry-run: ${finalization.v} commit finalisation (${finalization.src}) and no write receipt (M-19).`
      : `${family.id}: the 0x64 ack model byte is ${ack.v.toUpperCase()} on this build (${ack.src}); ack correlation is not qualified.`,
    `Commit finalisation: ${finalization.v.toUpperCase()} (${finalization.src}).`,
    'Every payload is caller-supplied; the engine only orders the profile triad and emits the shared envelope.',
  ];
  return {
    executable: false,
    deviceExecution: ack.v === 'observed' ? 'requires-operator-authorization' : 'gated-unqualified',
    deviceQualified: false,
    gatedReasons: reasons,
    warnings: [
      'Envelope + triad order come from the registry profile; nothing about the device payload field map was inferred.',
    ],
  };
}

function assemblePlan(assembly: PlanAssembly): TransferPlan {
  const { family, modelId, chunks } = assembly;
  const profile = transferProfileOf(modelId);
  const triad = transferTriadOf(modelId, family.id);
  const funcs = resolveTransferTriad(modelId, family.id);
  let chunkElementsSum = 0;
  let maxChunkElements = 0;
  for (const chunk of chunks) {
    assertChunkCount(chunk.elementCount, `${family.id} chunk`);
    chunkElementsSum += chunk.elementCount;
    maxChunkElements = Math.max(maxChunkElements, chunk.elementCount);
  }
  // The device's own reassembly bound (VP4 0x4000) can only LOWER the catalogue
  // cap — never raise it.
  const deviceCap = profile.maxBytes.v;
  const stagingCap = Math.min(
    assembly.maxStagingBytes ?? GEN3_TRANSFER_STAGING_LIMIT_BYTES,
    deviceCap ?? Number.POSITIVE_INFINITY,
  );
  assertTransferSizeGuard(
    {
      stagedBytes: assembly.stagedBytes,
      chunkCount: chunks.length,
      chunkElementsSum,
      declaredElements: assembly.declaredElements,
      maxChunkElements,
      maxStagingBytes: stagingCap,
    },
    family.id,
  );

  const frames: Uint8Array[] = [];
  const steps: TransferStep[] = [];
  const push = (role: TransferStepRole, func: number, payload: Uint8Array, elementCount: number | null): void => {
    const frame = buildTransferFrame(modelId, func, payload);
    frames.push(frame);
    steps.push({
      index: steps.length,
      role,
      func,
      frame,
      elementCount,
      destructive: role === 'commit' && family.destructiveCommit,
    });
  };
  push('begin', funcs.begin, assembly.beginPayload, assembly.declaredElements);
  for (const chunk of chunks) push('chunk', funcs.chunk, chunk.payload, chunk.elementCount);
  push('commit', funcs.commit, assembly.commitPayload, null);

  const groupBytes = concatBytes(frames);
  const destructiveFunctions = steps
    .filter((step) => step.destructive)
    .map((step) => step.func)
    .filter((func, index, all) => all.indexOf(func) === index);
  const gate = assembly.gate ?? planGate(family, modelId);
  return {
    family: family.id,
    label: family.label,
    modelId,
    funcs,
    triad: Object.freeze({ id: triad.id, payloadKind: triad.payloadKind }),
    transfer: transferPlanShape(modelId, family.id),
    elementUnit: family.elementUnit,
    steps,
    declaredElements: assembly.declaredElements,
    stagedBytes: assembly.stagedBytes,
    totalBytes: groupBytes.length,
    groupBytes,
    hasDestructiveCommit: destructiveFunctions.length > 0,
    destructiveFunctions,
    deviceExecution: gate.deviceExecution,
    executable: gate.executable,
    deviceQualified: gate.deviceQualified,
    evidence: assembly.evidence ?? family.evidence,
    gatedReasons: gate.gatedReasons,
    warnings: [...gate.warnings, ...(assembly.extraWarnings ?? [])],
  };
}

/* ------------------------------------------------------------------------- *
 * Family plan builders (dry-run)
 * ------------------------------------------------------------------------- */

export interface PresetRestorePlanInput {
  readonly modelId: number;
  readonly slot: number;
  /** raw_patch as little-endian u16 words (8,192 FM3 / 16,384 III). */
  readonly words: ArrayLike<number>;
  readonly chunkWords?: number;
  readonly maxStagingBytes?: number;
}

/** Plan a preset-slot / edit-buffer restore. */
export function buildPresetRestorePlan(input: PresetRestorePlanInput): TransferPlan {
  const family = gen3TransferFamily('preset-restore');
  assertSupportedModel(family, input.modelId, 'buildPresetRestorePlan');
  const chunkWords = input.chunkWords ?? family.canonicalChunkElements;
  assertChunkCount(chunkWords, 'buildPresetRestorePlan chunkWords');
  const wordCount = input.words.length;
  if (wordCount < 1) throw new Error('buildPresetRestorePlan: at least one word is required');
  const chunks: { payload: Uint8Array; elementCount: number }[] = [];
  for (let start = 0; start < wordCount; start += chunkWords) {
    const words = sliceWords(input.words, start, Math.min(start + chunkWords, wordCount));
    chunks.push({ payload: buildU16ChunkPayload(words), elementCount: words.length });
  }
  return assemblePlan({
    family,
    modelId: input.modelId,
    beginPayload: buildPresetRestoreBeginPayload(input.slot, wordCount),
    chunks,
    commitPayload: buildXor16FooterPayload(input.words),
    declaredElements: wordCount,
    stagedBytes: wordCount * 2,
    ...(input.maxStagingBytes !== undefined ? { maxStagingBytes: input.maxStagingBytes } : {}),
  });
}

export interface SystemRestorePlanInput {
  readonly modelId: number;
  readonly words: ArrayLike<number>;
  readonly chunkWords?: number;
  readonly maxStagingBytes?: number;
}

/** Plan a system + global-blocks + FC restore. */
export function buildSystemRestorePlan(input: SystemRestorePlanInput): TransferPlan {
  const family = gen3TransferFamily('system-restore');
  assertSupportedModel(family, input.modelId, 'buildSystemRestorePlan');
  const chunkWords = input.chunkWords ?? family.canonicalChunkElements;
  assertChunkCount(chunkWords, 'buildSystemRestorePlan chunkWords');
  const wordCount = input.words.length;
  if (wordCount < 1) throw new Error('buildSystemRestorePlan: at least one word is required');
  const chunks: { payload: Uint8Array; elementCount: number }[] = [];
  for (let start = 0; start < wordCount; start += chunkWords) {
    const words = sliceWords(input.words, start, Math.min(start + chunkWords, wordCount));
    chunks.push({ payload: buildU16ChunkPayload(words), elementCount: words.length });
  }
  return assemblePlan({
    family,
    modelId: input.modelId,
    beginPayload: buildSystemRestoreBeginPayload(wordCount),
    chunks,
    commitPayload: buildXor16FooterPayload(input.words),
    declaredElements: wordCount,
    stagedBytes: wordCount * 2,
    ...(input.maxStagingBytes !== undefined ? { maxStagingBytes: input.maxStagingBytes } : {}),
  });
}

/**
 * Plan a restore from a parsed `0x77/0x78/0x79` dump. The chunk element counts
 * are read from the wire (never assumed) and the header's declared word count
 * must equal the assembled total.
 */
export interface PresetRestoreDumpLike {
  readonly modelId: number;
  readonly headerPayload: Uint8Array;
  readonly chunkPayloads: readonly Uint8Array[];
}

export function planPresetRestoreFromDump(dump: PresetRestoreDumpLike): TransferPlan {
  if (dump.headerPayload.length !== 5) {
    throw new Error(
      `planPresetRestoreFromDump: header payload is ${dump.headerPayload.length} bytes, expected 5`,
    );
  }
  const slot = ((dump.headerPayload[0] ?? 0) & 0x7f) * 128 + ((dump.headerPayload[1] ?? 0) & 0x7f);
  const declaredWords = decodeTransferSeptets(dump.headerPayload.subarray(2, 5), 3);
  const words: number[] = [];
  for (let index = 0; index < dump.chunkPayloads.length; index++) {
    const payload = dump.chunkPayloads[index];
    if (payload.length < 2) {
      throw new Error(`planPresetRestoreFromDump: chunk ${index + 1} has no element count`);
    }
    const count = decode14(payload[0], payload[1]);
    assertChunkCount(count, `planPresetRestoreFromDump chunk ${index + 1}`);
    if (payload.length !== 2 + count * 3) {
      throw new Error(
        `planPresetRestoreFromDump: chunk ${index + 1} declares ${count} words but carries ` +
          `${payload.length} payload bytes (expected ${2 + count * 3})`,
      );
    }
    for (let w = 0; w < count; w++) {
      const off = 2 + w * 3;
      words.push(
        ((payload[off] ?? 0) |
          ((payload[off + 1] ?? 0) << 7) |
          ((payload[off + 2] ?? 0) << 14)) &
          0xffff,
      );
    }
  }
  if (words.length !== declaredWords) {
    throw new Error(
      `planPresetRestoreFromDump: header declares ${declaredWords} words, chunks carry ${words.length}`,
    );
  }
  return buildPresetRestorePlan({ modelId: dump.modelId, slot, words });
}

/** Plan a restore from a parsed `0x51/0x52/0x53` dump. */
export interface SystemRestoreDumpLike {
  readonly modelId: number;
  readonly declaredWords: number;
  readonly words: ArrayLike<number>;
}

export function planSystemRestoreFromDump(dump: SystemRestoreDumpLike): TransferPlan {
  if (dump.words.length !== dump.declaredWords) {
    throw new Error(
      `planSystemRestoreFromDump: header declares ${dump.declaredWords} words, got ${dump.words.length}`,
    );
  }
  return buildSystemRestorePlan({ modelId: dump.modelId, words: dump.words });
}

export interface UserCabRestorePlanInput {
  readonly modelId: number;
  readonly destination: number;
  /** 2,048 u32 words for a canonical 8 KB record. */
  readonly words: ArrayLike<number>;
  readonly chunkWords?: number;
  readonly maxStagingBytes?: number;
}

/** Plan a user-cab record restore. Dry-run only (`USER_CAB_DEVICE_RESTORE_GATE`). */
export function buildUserCabRestorePlan(input: UserCabRestorePlanInput): TransferPlan {
  const family = gen3TransferFamily('user-cab-restore');
  assertSupportedModel(family, input.modelId, 'buildUserCabRestorePlan');
  const chunkWords = input.chunkWords ?? family.canonicalChunkElements;
  assertChunkCount(chunkWords, 'buildUserCabRestorePlan chunkWords');
  const wordCount = input.words.length;
  if (wordCount < 1) throw new Error('buildUserCabRestorePlan: at least one word is required');
  const chunks: { payload: Uint8Array; elementCount: number }[] = [];
  for (let start = 0; start < wordCount; start += chunkWords) {
    const words = sliceWords(input.words, start, Math.min(start + chunkWords, wordCount));
    chunks.push({ payload: buildU32ChunkPayload(words), elementCount: words.length });
  }
  let xor = 0;
  for (let i = 0; i < wordCount; i++) xor = (xor ^ (input.words[i] >>> 0)) >>> 0;
  if (xor !== xor32Words(input.words)) throw new Error('buildUserCabRestorePlan: XOR32 mismatch');
  return assemblePlan({
    family,
    modelId: input.modelId,
    beginPayload: buildUserCabRestoreBeginPayload(input.destination, wordCount),
    chunks,
    commitPayload: buildXor32FooterPayload(xor),
    declaredElements: wordCount,
    stagedBytes: wordCount * 4,
    ...(input.maxStagingBytes !== undefined ? { maxStagingBytes: input.maxStagingBytes } : {}),
  });
}

/** Plan a restore from a parsed `0x7A/0x7B/0x7C` record. */
export interface UserCabRestoreRecordLike {
  readonly slot: number;
  readonly wordCount: number;
  readonly words: ArrayLike<number>;
}

export function planUserCabRestoreFromRecord(
  modelId: number,
  record: UserCabRestoreRecordLike,
): TransferPlan {
  if (record.words.length !== record.wordCount) {
    throw new Error(
      `planUserCabRestoreFromRecord: record declares ${record.wordCount} words, got ${record.words.length}`,
    );
  }
  return buildUserCabRestorePlan({
    modelId,
    destination: record.slot,
    words: record.words,
  });
}

export interface BlockRestorePlanInput {
  readonly modelId: number;
  /** Restore `0x74` page field — semantics not pinned (D-09). */
  readonly page: number;
  /** Positional paramId values (u16), in dump order. */
  readonly values: ArrayLike<number>;
  readonly chunkValues?: number;
  readonly maxStagingBytes?: number;
}

/** Plan a block-page restore. Dry-run only (D-09, no fixture). */
export function buildBlockRestorePlan(input: BlockRestorePlanInput): TransferPlan {
  const family = gen3TransferFamily('block-restore');
  assertSupportedModel(family, input.modelId, 'buildBlockRestorePlan');
  const chunkValues = input.chunkValues ?? 256;
  assertChunkCount(chunkValues, 'buildBlockRestorePlan chunkValues');
  const count = input.values.length;
  if (count < 1) throw new Error('buildBlockRestorePlan: at least one value is required');
  if (count > 0x3fff) {
    throw new Error(`buildBlockRestorePlan: ${count} values do not fit the 2x7 begin count`);
  }
  const chunks: { payload: Uint8Array; elementCount: number }[] = [];
  for (let start = 0; start < count; start += chunkValues) {
    const values = sliceWords(input.values, start, Math.min(start + chunkValues, count));
    chunks.push({ payload: buildU16ChunkPayload(values), elementCount: values.length });
  }
  return assemblePlan({
    family,
    modelId: input.modelId,
    beginPayload: buildBlockRestoreBeginPayload(input.page, count),
    chunks,
    commitPayload: new Uint8Array(0),
    declaredElements: count,
    stagedBytes: count * 2,
    ...(input.maxStagingBytes !== undefined ? { maxStagingBytes: input.maxStagingBytes } : {}),
  });
}

export interface PackedUploadPlanInput {
  readonly modelId: number;
  /** Packed 7-bit payload; must be a whole number of 480-byte chunks. */
  readonly payload: Uint8Array;
  /** Begin body byte 0 — unresolved, caller-supplied. */
  readonly beginByte0: number;
  /** Accumulated XOR carried by `0x5F`; the caller owns this value. */
  readonly accumulatedXor: number;
  readonly chunkBytes?: number;
  readonly maxStagingBytes?: number;
}

/** Plan a 0x5D/0x5E/0x5F upload. Dry-run only. */
export function buildPackedUploadPlan(input: PackedUploadPlanInput): TransferPlan {
  const family = gen3TransferFamily('upload-5d');
  assertSupportedModel(family, input.modelId, 'buildPackedUploadPlan');
  const chunkBytes = input.chunkBytes ?? family.canonicalChunkElements;
  assertChunkCount(chunkBytes, 'buildPackedUploadPlan chunkBytes');
  const totalBytes = input.payload.length;
  if (totalBytes < 1 || totalBytes % chunkBytes !== 0) {
    throw new Error(
      `buildPackedUploadPlan: payload is ${totalBytes} bytes; 0x5E requires whole ` +
        `${chunkBytes}-byte chunks`,
    );
  }
  const chunks: { payload: Uint8Array; elementCount: number }[] = [];
  for (let start = 0; start < totalBytes; start += chunkBytes) {
    const bytes = input.payload.subarray(start, start + chunkBytes);
    chunks.push({ payload: buildByteChunkPayload(bytes), elementCount: bytes.length });
  }
  return assemblePlan({
    family,
    modelId: input.modelId,
    beginPayload: buildPackedUploadBeginPayload(totalBytes, input.beginByte0),
    chunks,
    commitPayload: buildXor32FooterPayload(input.accumulatedXor),
    declaredElements: totalBytes,
    stagedBytes: totalBytes,
    ...(input.maxStagingBytes !== undefined ? { maxStagingBytes: input.maxStagingBytes } : {}),
    extraWarnings: [
      'accumulatedXor is caller-supplied; the END finalization width is not independently verified.',
    ],
  });
}

export interface WordUploadPlanInput {
  readonly modelId: number;
  /** Begin mode byte (`buf[8]`); selects the commit path. */
  readonly mode: number;
  readonly words: ArrayLike<number>;
  /** Unassigned begin bytes — caller-supplied. */
  readonly unknowns: { readonly b6: number; readonly b7: number; readonly b9: number };
  readonly chunkWords?: number;
  readonly maxStagingBytes?: number;
}

function buildWordUploadPlan(
  familyId: 'upload-6a' | 'upload-71',
  input: WordUploadPlanInput,
): TransferPlan {
  const family = gen3TransferFamily(familyId);
  assertSupportedModel(family, input.modelId, `buildWordUploadPlan(${familyId})`);
  const chunkWords = input.chunkWords ?? family.canonicalChunkElements;
  assertChunkCount(chunkWords, `buildWordUploadPlan(${familyId}) chunkWords`);
  const wordCount = input.words.length;
  if (wordCount < 1) throw new Error(`buildWordUploadPlan(${familyId}): at least one word`);
  if (wordCount > 0x3fff) {
    throw new Error(`buildWordUploadPlan(${familyId}): ${wordCount} words do not fit the 2x7 total`);
  }
  const chunks: { payload: Uint8Array; elementCount: number }[] = [];
  for (let start = 0; start < wordCount; start += chunkWords) {
    const words = sliceWords(input.words, start, Math.min(start + chunkWords, wordCount));
    chunks.push({ payload: buildU32ChunkPayload(words), elementCount: words.length });
  }
  return assemblePlan({
    family,
    modelId: input.modelId,
    beginPayload: buildWordUploadBeginPayload(wordCount, input.mode, input.unknowns),
    chunks,
    commitPayload: new Uint8Array(0),
    declaredElements: wordCount,
    stagedBytes: wordCount * 4,
    ...(input.maxStagingBytes !== undefined ? { maxStagingBytes: input.maxStagingBytes } : {}),
  });
}

/** Plan a 0x6A/0x6B/0x6C upload. Dry-run only. */
export function buildWordUploadPlan6A(input: WordUploadPlanInput): TransferPlan {
  return buildWordUploadPlan('upload-6a', input);
}

/** Plan a 0x71/0x72/0x73 upload. Dry-run only. */
export function buildWordUploadPlan71(input: WordUploadPlanInput): TransferPlan {
  return buildWordUploadPlan('upload-71', input);
}

/* ------------------------------------------------------------------------- *
 * Profile-driven triad plan (the parameterised path)
 * ------------------------------------------------------------------------- */

export interface TriadTransferPlanInput {
  readonly modelId: number;
  /** A catalogued family whose triad this device lists (firmware is refused). */
  readonly family: TransferFamilyId;
  /** Begin payload, caller-supplied — the engine never infers a field map. */
  readonly beginPayload: Uint8Array;
  readonly chunks: readonly {
    readonly payload: Uint8Array;
    readonly elementCount: number;
  }[];
  /** Commit payload (empty for a family whose finalisation is an empty frame). */
  readonly commitPayload?: Uint8Array;
  readonly declaredElements: number;
  /** Defaults to `declaredElements x elementUnit` when omitted. */
  readonly stagedBytes?: number;
  readonly maxStagingBytes?: number;
}

function elementUnitBytes(unit: TransferElementUnit): number | null {
  if (unit === 'u16') return 2;
  if (unit === 'u32') return 4;
  if (unit === 'byte') return 1;
  return null;
}

/** Map a registry evidence class onto the engine's evidence ladder. */
function gen3EvidenceOf(e: EvidenceClass): Gen3Evidence {
  if (e === 'Physical-device-validated') return 'physical-device-validated';
  if (e === 'Offline-validated') return 'offline-validated';
  if (e === 'Documented' || e === 'Dynamically-observed(offline)') return 'documented';
  if (e === 'Statically-identified' || e === 'Editor-only') return 'statically-identified';
  if (e === 'Hypothesis') return 'hypothesis';
  return 'blocked';
}

/**
 * Build a transfer plan from the DEVICE PROFILE alone: the triad, the block size
 * and the reassembly bound come from `deviceProfile(modelId).transfer`; every
 * payload is caller-supplied. This is how AM4 (`5D/60/6A/71/7D`) and VP4
 * (`60/6A/71/7D`) are exercised without inventing a payload field map, and it is
 * the only builder that accepts those models.
 *
 * Dry-run only, always: `executable` is false and the gate names the device's
 * own ack/finalisation state.
 */
export function buildTriadTransferPlan(input: TriadTransferPlanInput): TransferPlan {
  const family = gen3TransferFamily(input.family);
  if (family.id === 'firmware') {
    throw new Error(
      `buildTriadTransferPlan: ${GEN3_TRANSFER_FIRMWARE_GATE.reason} `,
    );
  }
  const triad = transferTriadOf(input.modelId, family.id);
  const profile = transferProfileOf(input.modelId);
  const unitBytes = elementUnitBytes(family.elementUnit);
  if (input.stagedBytes === undefined && unitBytes === null) {
    throw new Error(
      `buildTriadTransferPlan: the ${family.elementUnit} element unit on model ` +
        `0x${input.modelId.toString(16)} is not established — supply stagedBytes explicitly ` +
        '(the engine never invents a payload width).',
    );
  }
  const stagedBytes = input.stagedBytes ?? input.declaredElements * (unitBytes as number);
  if (input.declaredElements < 1) {
    throw new Error('buildTriadTransferPlan: at least one element is required');
  }
  return assemblePlan({
    family,
    modelId: input.modelId,
    beginPayload: input.beginPayload,
    chunks: input.chunks,
    commitPayload: input.commitPayload ?? new Uint8Array(0),
    declaredElements: input.declaredElements,
    stagedBytes,
    ...(input.maxStagingBytes !== undefined ? { maxStagingBytes: input.maxStagingBytes } : {}),
    gate: profileTriadGate(profile, family),
    evidence: gen3EvidenceOf(triad.evidence.e),
    extraWarnings: [
      `Triad resolved from the ${profile.containerProfile} profile: ` +
        `${profile.blockSeptets.v ?? 'unknown'}-septet blocks, ` +
        `${profile.headerPayloadSeptets.v ?? 'unknown'}-septet header, ` +
        `count unit ${profile.countUnit.v ?? 'unknown'}, integrity ${profile.integrity.v ?? 'unknown'}.`,
    ],
  });
}

/* ------------------------------------------------------------------------- *
 * Session preflight / completion (0x69..0x6D, read-only)
 * ------------------------------------------------------------------------- */

export interface TransferSessionPreflightRead {
  readonly subOp: number;
  readonly field: 'state' | 'mode' | 'totalSize' | 'cursor' | 'aux';
  readonly frame: Uint8Array;
}

/**
 * The five read-only session peeks a caller should issue before a begin and
 * after a commit. The frames are the package-9 `0x69..0x6D` builders; parsing
 * replies uses `parseTransferSession*`.
 */
export function buildTransferSessionPreflightReads(modelId: number): readonly TransferSessionPreflightRead[] {
  const entries: Array<[number, TransferSessionPreflightRead['field'], number[]]> = [
    [SUB_TRANSFER_SESSION_STATE_READ, 'state', buildTransferSessionStateRead(modelId)],
    [SUB_TRANSFER_SESSION_MODE_READ, 'mode', buildTransferSessionModeRead(modelId)],
    [SUB_TRANSFER_SESSION_TOTAL_READ, 'totalSize', buildTransferSessionTotalRead(modelId)],
    [SUB_TRANSFER_SESSION_CURSOR_READ, 'cursor', buildTransferSessionCursorRead(modelId)],
    [SUB_TRANSFER_SESSION_AUX_READ, 'aux', buildTransferSessionAuxRead(modelId)],
  ];
  return entries.map(([subOp, field, frame]) => ({
    subOp,
    field,
    frame: Uint8Array.from(frame),
  }));
}

export interface TransferSessionSnapshot {
  readonly state: number | null;
  readonly mode: number | null;
  readonly totalSize: number | null;
  readonly cursor: number | null;
  readonly aux: number | null;
}

export interface TransferSessionAssessment {
  /** `idle` / `active` / `error` / `complete`, or null for an unknown ordinal. */
  readonly stateName: string | null;
  readonly canBegin: boolean;
  readonly reason: string;
}

/**
 * A begin is only safe from `idle` or `complete`. `active` is the documented
 * wedge after an aborted transfer ("an aborted transfer leaves state=1 and
 * blocks the next begin"); `error` and an unreadable/unknown state also refuse.
 */
export function assessTransferSessionBeforeBegin(
  snapshot: TransferSessionSnapshot,
): TransferSessionAssessment {
  if (snapshot.state === null) {
    return {
      stateName: null,
      canBegin: false,
      reason: 'session state is unreadable; do not write blind into an unknown session',
    };
  }
  const stateName = GEN3_TRANSFER_SESSION_STATES[snapshot.state] ?? null;
  if (snapshot.state === 0) {
    return { stateName, canBegin: true, reason: 'session idle' };
  }
  if (snapshot.state === 3) {
    return { stateName, canBegin: true, reason: 'session complete' };
  }
  if (snapshot.state === 1) {
    return {
      stateName,
      canBegin: false,
      reason: 'session active — an aborted transfer leaves state=1 and blocks the next begin',
    };
  }
  if (snapshot.state === 2) {
    return { stateName, canBegin: false, reason: 'session error — do not begin on top of it' };
  }
  return {
    stateName,
    canBegin: false,
    reason: `unrecognised session state ${snapshot.state}`,
  };
}

export interface TransferCompletionCheck {
  readonly snapshot: TransferSessionSnapshot;
  readonly stateName: string | null;
  readonly stateComplete: boolean;
  readonly stateError: boolean;
  /** The documented `cursor == total` completion signal. */
  readonly cursorReachedTotal: boolean;
  readonly verified: boolean;
  readonly declaredStagedBytes: number;
  readonly note: string;
}

/**
 * Interpret a post-commit session snapshot. `verified` is true on state 3
 * (`complete`) or `cursor == total`; a mismatch is the documented silent
 * non-commit (U1 8.5) even when every `0x64` ack was code 0.
 */
export function evaluateTransferCompletion(
  snapshot: TransferSessionSnapshot,
  declaredStagedBytes: number,
): TransferCompletionCheck {
  const stateName = snapshot.state === null ? null : GEN3_TRANSFER_SESSION_STATES[snapshot.state] ?? null;
  const stateComplete = snapshot.state === 3;
  const stateError = snapshot.state === 2;
  const cursorReachedTotal =
    snapshot.cursor !== null && snapshot.totalSize !== null && snapshot.cursor === snapshot.totalSize;
  const verified = !stateError && (stateComplete || cursorReachedTotal);
  const note = verified
    ? 'session reports completion (state 3 or cursor == total)'
    : stateError
      ? 'session reports error; the device did not commit'
      : 'session does not report completion — treat as a silent non-commit (U1 8.5)';
  return {
    snapshot,
    stateName,
    stateComplete,
    stateError,
    cursorReachedTotal,
    verified,
    declaredStagedBytes,
    note,
  };
}

/* ------------------------------------------------------------------------- *
 * Runtime: injected transport, explicit authorization, no retries
 * ------------------------------------------------------------------------- */

/**
 * The caller-owned transport. The library never creates one.
 *
 * `send` writes one complete frame. `onReply` resolves the next device frame,
 * or `null` when `timeoutMs` elapses. The transport owns the timer; the engine
 * never starts one (which keeps it deterministic and browser-safe).
 */
export interface TransferTransport {
  send(frame: Uint8Array): void | Promise<void>;
  onReply(timeoutMs: number): Uint8Array | null | Promise<Uint8Array | null>;
}

/** Explicit operator authorization for a destructive commit. */
export interface TransferAuthorization {
  readonly authorized: true;
  /** Who authorized the write (non-empty). */
  readonly operator: string;
  /** Why the write is being made (non-empty). */
  readonly reason: string;
}

/** Minimal AbortSignal shape — accepts a real `AbortSignal` structurally. */
export interface TransferAbortSignal {
  readonly aborted: boolean;
}

export type TransferRunStatus =
  | 'completed'
  | 'rejected'
  | 'timeout'
  | 'aborted'
  | 'unexpected-reply'
  | 'bad-reply'
  | 'gated'
  | 'transport-error';

export type TransferRunEvent =
  | { readonly type: 'sent'; readonly stepIndex: number; readonly role: TransferStepRole; readonly func: number; readonly bytes: number }
  | { readonly type: 'ack'; readonly stepIndex: number; readonly ack: Gen3Ack }
  | { readonly type: 'event-frame'; readonly stepIndex: number; readonly ack: Gen3Ack }
  | { readonly type: 'gate'; readonly reason: string };

export interface TransferRunOptions {
  readonly transport: TransferTransport;
  /** Required before the first frame when the plan has a destructive commit. */
  readonly authorization?: TransferAuthorization;
  /** Reply timeout handed to `transport.onReply` (default 3000 ms). */
  readonly timeoutMs?: number;
  readonly signal?: TransferAbortSignal;
  /** Model byte the `0x64` ack must carry (default: the FM3 firmware constant 0x11). */
  readonly ackModel?: number;
  /**
   * Optional `0x69..0x6D` preflight. When supplied, a snapshot that cannot be
   * read or whose state is not idle/complete refuses the begin before any frame
   * is sent (fail-closed).
   */
  readonly preflight?: () =>
    | TransferSessionSnapshot
    | null
    | Promise<TransferSessionSnapshot | null>;
  /** Optional post-commit `0x69..0x6D` probe for the `cursor == total` check. */
  readonly verifyCompletion?: () =>
    | TransferSessionSnapshot
    | null
    | Promise<TransferSessionSnapshot | null>;
  readonly onEvent?: (event: TransferRunEvent) => void;
}

export interface TransferRunResult {
  readonly status: TransferRunStatus;
  readonly framesSent: number;
  readonly bytesSent: number;
  readonly acks: readonly Gen3Ack[];
  /** Every `0x64` code the device emitted (code 0 = accepted). */
  readonly lastAck?: Gen3Ack;
  readonly error?: string;
  /** Always false: this engine never retries automatically. */
  readonly retryable: false;
  /** True when the device may still be mid-session (state 1) / in an unknown state. */
  readonly possibleWedge: boolean;
  /** Only present when `verifyCompletion` was supplied and returned a snapshot. */
  readonly completion?: TransferCompletionCheck;
  /** True when completion was not independently verified (code-0 acks only). */
  readonly silentNonCommitRisk: boolean;
}

function authorizationProblem(
  plan: TransferPlan,
  authorization: TransferAuthorization | undefined,
): string | null {
  if (!plan.hasDestructiveCommit) return null;
  if (authorization === undefined) {
    return (
      `refusing the ${plan.family} destructive commit without operator authorization ` +
      `(commit func(s): ${plan.destructiveFunctions.map((f) => '0x' + f.toString(16)).join(', ')})`
    );
  }
  if (authorization.authorized !== true) {
    return 'operator authorization must carry `authorized: true`';
  }
  if (typeof authorization.operator !== 'string' || authorization.operator.trim() === '') {
    return 'operator authorization must name the authorizing operator';
  }
  if (typeof authorization.reason !== 'string' || authorization.reason.trim() === '') {
    return 'operator authorization must state a reason';
  }
  return null;
}

/**
 * Drive a plan through the caller's transport.
 *
 * GATING IS FAIL-CLOSED: a plan with `executable: false` is refused before any
 * frame is sent, and a destructive commit without a complete
 * `TransferAuthorization` is refused before the first frame of the whole plan.
 * There is no auto-retry, no auto-resume and no default transport.
 */
export async function executeTransferPlan(
  plan: TransferPlan,
  options: TransferRunOptions,
): Promise<TransferRunResult> {
  const acks: Gen3Ack[] = [];
  const emit = (event: TransferRunEvent): void => {
    options.onEvent?.(event);
  };
  const gated = (reason: string): TransferRunResult => {
    emit({ type: 'gate', reason });
    return {
      status: 'gated',
      framesSent: 0,
      bytesSent: 0,
      acks,
      error: reason,
      retryable: false,
      possibleWedge: false,
      silentNonCommitRisk: true,
    };
  };

  if (!plan.executable) {
    return gated(
      `${plan.family} is dry-run only in this campaign` +
        (plan.gatedReasons.length > 0 ? `: ${plan.gatedReasons.join(' ')}` : ''),
    );
  }
  const authProblem = authorizationProblem(plan, options.authorization);
  if (authProblem !== null) return gated(authProblem);

  if (options.preflight !== undefined) {
    let snapshot: TransferSessionSnapshot | null;
    try {
      snapshot = await options.preflight();
    } catch (error) {
      return gated(`session preflight failed: ${(error as Error).message}`);
    }
    if (snapshot === null) {
      return gated(
        'session preflight could not read the 0x69 state; refusing to write blind into an unknown session',
      );
    }
    const assessment = assessTransferSessionBeforeBegin(snapshot);
    if (!assessment.canBegin) {
      return gated(`session preflight refused the begin: ${assessment.reason}`);
    }
  }

  const timeoutMs = options.timeoutMs ?? GEN3_TRANSFER_DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error(`executeTransferPlan: timeoutMs ${timeoutMs} is not positive`);
  }
  const ackModel = options.ackModel ?? GEN3_ACK_MODEL;
  let framesSent = 0;
  let bytesSent = 0;
  let lastAck: Gen3Ack | undefined;

  const stop = (
    status: TransferRunStatus,
    error: string,
    possibleWedge: boolean,
  ): TransferRunResult => ({
    status,
    framesSent,
    bytesSent,
    acks,
    ...(lastAck !== undefined ? { lastAck } : {}),
    error,
    retryable: false,
    possibleWedge,
    silentNonCommitRisk: true,
  });

  for (const step of plan.steps) {
    if (options.signal?.aborted === true) {
      return stop(
        'aborted',
        `aborted before step ${step.index + 1} (${step.role} 0x${step.func.toString(16)})`,
        framesSent > 0,
      );
    }
    try {
      await options.transport.send(step.frame);
    } catch (error) {
      return stop(
        'transport-error',
        `send failed at step ${step.index + 1}: ${(error as Error).message}`,
        framesSent > 0,
      );
    }
    framesSent += 1;
    bytesSent += step.frame.length;
    emit({ type: 'sent', stepIndex: step.index, role: step.role, func: step.func, bytes: step.frame.length });

    // A commit may be preceded on the same channel by a UI event frame
    // (0x1B preset-finalize / 0x3E transfer-complete); tolerate at most two.
    let eventFrames = 0;
    for (;;) {
      let reply: Uint8Array | null;
      try {
        reply = await options.transport.onReply(timeoutMs);
      } catch (error) {
        return stop(
          'transport-error',
          `reply failed at step ${step.index + 1}: ${(error as Error).message}`,
          true,
        );
      }
      if (reply === null) {
        return stop(
          'timeout',
          `no 0x64 ack for step ${step.index + 1} (${step.role} 0x${step.func.toString(16)}) ` +
            `within ${timeoutMs} ms — possible wedge; not retried`,
          true,
        );
      }
      let ack: Gen3Ack;
      try {
        ack = parseGen3Ack(reply, { expectedModel: ackModel });
      } catch (error) {
        return stop(
          'bad-reply',
          `step ${step.index + 1} reply is not a valid 0x64 ack: ${(error as Error).message}`,
          true,
        );
      }
      acks.push(ack);
      lastAck = ack;
      if (ack.echoedFunction !== step.func) {
        return stop(
          'unexpected-reply',
          `step ${step.index + 1} expected an ack for 0x${step.func.toString(16)}, ` +
            `got an ack for 0x${ack.echoedFunction.toString(16)} (out of order) — not retried`,
          true,
        );
      }
      if (ack.outcome === 'event') {
        emit({ type: 'event-frame', stepIndex: step.index, ack });
        eventFrames += 1;
        if (eventFrames > 2) {
          return stop(
            'bad-reply',
            `step ${step.index + 1} received more than two event frames and no code-0 ack`,
            true,
          );
        }
        continue;
      }
      emit({ type: 'ack', stepIndex: step.index, ack });
      if (ack.outcome === 'unknown') {
        return stop(
          'rejected',
          `step ${step.index + 1} returned undocumented result code 0x${ack.code.toString(16)} — ` +
            'terminating per the no-retry contract',
          true,
        );
      }
      if (ack.code !== 0) {
        return stop(
          'rejected',
          `step ${step.index + 1} rejected with code 0x${ack.code.toString(16)}` +
            (ack.meaning !== undefined ? ` (${ack.meaning})` : ''),
          true,
        );
      }
      break;
    }
  }

  let completion: TransferCompletionCheck | undefined;
  let probeError: string | undefined;
  if (options.verifyCompletion !== undefined) {
    let snapshot: TransferSessionSnapshot | null;
    try {
      snapshot = await options.verifyCompletion();
    } catch (error) {
      snapshot = null;
      probeError = `post-commit completion probe failed: ${(error as Error).message}`;
    }
    if (snapshot !== null) completion = evaluateTransferCompletion(snapshot, plan.stagedBytes);
    if (completion !== undefined && completion.stateError) {
      return {
        status: 'rejected',
        framesSent,
        bytesSent,
        acks,
        ...(lastAck !== undefined ? { lastAck } : {}),
        error: 'all acks were code 0 but the session reports state 2 (error)',
        retryable: false,
        possibleWedge: true,
        completion,
        silentNonCommitRisk: true,
      };
    }
  }

  return {
    status: 'completed',
    framesSent,
    bytesSent,
    acks,
    ...(lastAck !== undefined ? { lastAck } : {}),
    ...(probeError !== undefined ? { error: probeError } : {}),
    retryable: false,
    possibleWedge: false,
    ...(completion !== undefined ? { completion } : {}),
    silentNonCommitRisk: completion === undefined || !completion.verified,
  };
}
