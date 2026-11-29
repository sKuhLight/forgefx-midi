/**
 * Capability registry — public entry (`forgefx-midi/core/protocol/registry`).
 *
 * The single source of device facts (W-CORE C1). `deviceProfile(modelByte)`
 * returns a frozen profile and THROWS for an unknown model — there is no FM3
 * fallback. Availability is five-state; an unassessed operation is `unknown`,
 * never `confirmed-unsupported`.
 */
export * from './types.js';
export {
  DEVICE_PROFILES,
  DEVICE_SLUGS,
  SUPPORTED_MODEL_BYTES,
  profileByModelByte,
  profileBySlug,
} from './profiles.js';
export { buildRegistryDocument } from './registryDocument.js';
export {
  OPERATION_NAMESPACES,
  OPERATION_NAMESPACE_PREFIX,
  assertNoNumericOperationKey,
  canonicalOperationKey,
  canonicalToRegistryKey,
  deviceOperationKey,
  isCanonicalOperationKey,
  toCanonicalOperationKey,
} from './operationKeys.js';
export type { OperationNamespace } from './operationKeys.js';
export {
  DEVICE_DIVERGENCE_FIXTURE,
  NAMESPACE_COLLISION_FIXTURE,
} from './operationFixtures.js';
export type {
  CollisionMember,
  DeviceDivergence,
  DivergenceDevice,
  NamespaceCollision,
} from './operationFixtures.js';

import type {
  Availability,
  AvailabilityEntry,
  AvailabilityResult,
  DeviceProfile,
  DeviceSlug,
  OperationKeyParts,
} from './types.js';
import { canonicalOperationKey, canonicalToRegistryKey, toCanonicalOperationKey } from './operationKeys.js';
import { DEVICE_PROFILES, profileByModelByte, profileBySlug, SUPPORTED_MODEL_BYTES } from './profiles.js';

/** Raised when a model byte is not one of the five registry devices. */
export class UnsupportedModelError extends Error {
  readonly modelByte: number;
  readonly supportedModelBytes: readonly number[];
  constructor(modelByte: number) {
    const supported = SUPPORTED_MODEL_BYTES.map((b) => `0x${b.toString(16).toUpperCase()}`).join(', ');
    super(
      `unsupported model byte 0x${(modelByte >>> 0).toString(16).toUpperCase()} — the capability registry ` +
        `covers exactly five models: ${supported}. No FM3/profile fallback exists (W-CORE C1).`,
    );
    this.name = 'UnsupportedModelError';
    this.modelByte = modelByte;
    this.supportedModelBytes = SUPPORTED_MODEL_BYTES;
  }
}

function hex2(n: number): string {
  return n.toString(16).toUpperCase().padStart(2, '0');
}

/**
 * Wire field widths (PACKAGE 28, finding #5).
 *
 * The external top-level function is ONE 7-bit frame byte (frame byte 5), so
 * 0x00-0x7F. The func-1 sub-op is the 14-BIT field at bytes 6-7: logical
 * `0x9B` travels as `1B 01`, i.e. the field is 0x0000-0x3FFF. These are the
 * same boundaries `operationKeys.ts` enforces; a 7-bit bound here rejected
 * every real sub-op above 0x7F (0x81, 0x9B, 0x9F, 0xA0 …).
 */
const MAX_FUNC_BYTE = 0x7f;
const MAX_SUB_FIELD = 0x3fff;

function assertFuncByte(func: number, where: string): void {
  if (!Number.isInteger(func) || func < 0 || func > MAX_FUNC_BYTE) {
    throw new Error(`${where}: func must be a 7-bit integer 0..0x7F: ${func}`);
  }
}

function assertSubField(sub: number, where: string): void {
  if (!Number.isInteger(sub) || sub < 0 || sub > MAX_SUB_FIELD) {
    throw new Error(`${where}: sub must be a 14-bit integer 0..0x3FFF (wire bytes 6-7): ${sub}`);
  }
}

/**
 * Raised when a device-scoped operation key is resolved against a DIFFERENT
 * device's profile (PACKAGE 28, finding #6).
 *
 * `fm9|sub:0x01/0x9B` names the FM9's operation, full stop. Resolving it
 * against the FM3 profile would silently return the FM3 assessment — a
 * cross-profile answer to a device-qualified question. The guard makes that
 * impossible instead of merely unlikely.
 */
export class OperationKeyDeviceScopeError extends Error {
  readonly scope: string;
  readonly profileSlug: DeviceSlug;
  readonly profileModelByte: number;
  constructor(reference: string, scope: string, profile: DeviceProfile) {
    super(
      `operation key "${reference}" is device-scoped to "${scope}" but was resolved against the ` +
        `${profile.slug} profile (model byte ${profile.modelByte.hex}) — a device-qualified key only ` +
        'matches its own profile (W-CORE C1).',
    );
    this.name = 'OperationKeyDeviceScopeError';
    this.scope = scope;
    this.profileSlug = profile.slug;
    this.profileModelByte = profile.modelByte.v;
  }
}

/** Optional device scope on a canonical key (`fm3|…`, `0x11|…`, `*|…`). */
const DEVICE_SCOPE = /^(\*|[a-z0-9-]+)\|/i;

/**
 * Reject a device-qualified key that names another device before it can be
 * flattened into the unqualified availability vocabulary.
 */
function assertScopeMatchesProfile(profile: DeviceProfile, reference: string): void {
  const scope = DEVICE_SCOPE.exec(reference.trim())?.[1];
  if (scope === undefined || scope === '*') return;
  const matches = /^0x[0-9a-f]{1,2}$/i.test(scope)
    ? profile.modelByte.v === Number.parseInt(scope.slice(2), 16)
    : profile.slug === scope.toLowerCase();
  if (!matches) throw new OperationKeyDeviceScopeError(reference.trim(), scope, profile);
}

/**
 * Frozen profile for a model byte. THROWS `UnsupportedModelError` for anything
 * that is not 0x10/0x11/0x12/0x14/0x15 — including bytes that merely look
 * gen-3.
 */
export function deviceProfile(modelByte: number): DeviceProfile {
  const profile = profileByModelByte(modelByte);
  if (profile === undefined) throw new UnsupportedModelError(modelByte);
  return profile;
}

/** Frozen profile for a slug. THROWS for an unknown slug (same discipline). */
export function deviceProfileBySlug(slug: string): DeviceProfile {
  const profile = profileBySlug(slug);
  if (profile === undefined) {
    const supported = (Object.keys(DEVICE_PROFILES) as DeviceSlug[]).join(', ');
    throw new Error(`unsupported device slug "${slug}" — supported: ${supported}`);
  }
  return profile;
}

/**
 * Build a namespace-qualified operation key (W-CORE C8).
 *
 * The flat capability-registry vocabulary is kept for the two namespaces the
 * availability tables cover (`func:0x5D`, `func:0x01/sub:0x2E`) so the ForgeFX/
 * AXIS contract does not change. Every OTHER namespace now returns its explicit
 * prefix, because the package-14 placeholders collided:
 *
 *   monitor_addr 0x19  was `func:0x19` (the SAME key as top-level 0x19) → `mon:0x19`
 *   internal_ipc 0x10  was `func:0x10` (the SAME key as top-level 0x10) → `ipc:0x10`
 *   pseudo_block 0xCE  was `func:0xCE`                                → `pseudo:0xCE`
 *   parameter_plane    was `param:*`                                  → `param:<device>`
 *   transfer           was `transfer:*`                               → `xfer:0x5D`
 *   firmware_container was `transfer:*`                               → `container:0x1C`
 *
 * Use {@link canonicalOperationKey} when an explicit `top:`/`sub:` spelling is
 * wanted; this function is the availability-table builder.
 *
 * Field bounds follow the wire, not the key's shape: `func` is the 7-bit frame
 * byte (0..0x7F) and a func-1 `sub` is the 14-bit field at bytes 6-7
 * (0..0x3FFF) — the same boundaries as `canonicalOperationKey()`.
 */
export function operationKey(
  namespace: OperationKeyParts['namespace'],
  func: number,
  sub?: number,
  device?: DeviceSlug | '*',
): string {
  if (namespace === 'external_top' || namespace === 'func1_sub') {
    assertFuncByte(func, 'operationKey');
    if (namespace === 'func1_sub' && sub === undefined) {
      throw new Error('operationKey: func1_sub requires a sub-op (a func-only key is ambiguous)');
    }
    if (sub !== undefined) {
      assertSubField(sub, 'operationKey');
      return `func:0x${hex2(func)}/sub:0x${hex2(sub)}`;
    }
    return `func:0x${hex2(func)}`;
  }
  return canonicalOperationKey(namespace, func, sub, device);
}

/**
 * Normalise a caller-supplied operation reference to the flat registry key used
 * by `DeviceProfile.availability`.
 *
 * Accepts the legacy references (`0x5D`, `func:0x01/sub:0x2E`) AND the canonical
 * C8 keys (`top:0x5D`, `sub:0x01/0x2E`, `fm3|top:0x5D`). A canonical namespace
 * the availability tables do not cover (monitor address, IPC word, editor path,
 * event) is returned in canonical form and simply has no entry — which is
 * `unknown`, never `confirmed-unsupported`.
 *
 * A func-1 sub-op is normalised up to the real 14-bit field (0x3FFF), matching
 * {@link operationKey}: `func:0x01/sub:0x9B` and `func:0x01/sub:0x9F` are
 * ordinary keys, not out-of-range ones. Normalisation is profile-free, so a
 * device scope (`fm3|…`) bridges to the flat vocabulary here; the profile-aware
 * lookups ({@link describeAvailability}/{@link availabilityOf}) are the ones
 * that reject a scope naming another device.
 */
export function normalizeOperationId(operationId: string | number): string {
  if (typeof operationId === 'number') {
    if (!Number.isInteger(operationId) || operationId < 0 || operationId > MAX_FUNC_BYTE) {
      throw new Error(`normalizeOperationId: func must be a 7-bit integer: ${operationId}`);
    }
    return `func:0x${hex2(operationId)}`;
  }
  const raw = operationId.trim();
  const bare = raw.match(/^0x([0-9a-f]{1,2})$/i);
  if (bare !== null) return `func:0x${hex2(Number.parseInt(bare[1], 16))}`;
  const sub = raw.match(/^0x([0-9a-f]{1,2})\/sub:(0x[0-9a-f]{1,4})$/i);
  if (sub !== null) {
    const subOp = Number.parseInt(sub[2].slice(2), 16);
    assertSubField(subOp, 'normalizeOperationId');
    return `func:0x${hex2(Number.parseInt(sub[1], 16))}/sub:0x${hex2(subOp)}`;
  }
  const fn = raw.match(/^func:0x([0-9a-f]{2})(?:\/sub:0x([0-9a-f]{1,4}))?$/i);
  if (fn !== null) {
    const head = `func:0x${fn[1].toUpperCase()}`;
    if (fn[2] === undefined) return head;
    const subOp = Number.parseInt(fn[2], 16);
    assertSubField(subOp, 'normalizeOperationId');
    return `${head}/sub:0x${hex2(subOp)}`;
  }
  if (raw === 'param:*' || raw === 'transfer:*' || raw === 'func:unmapped/*') return raw;

  // Canonical C8 keys (`top:…`, `sub:…`, `mon:…`, …). Map the two namespaces the
  // availability tables cover onto their flat form; anything else stays canonical
  // (and therefore unassessed → unknown).
  const canonical = toCanonicalOperationKey(raw);
  return canonicalToRegistryKey(canonical) ?? canonical;
}

function resolveProfile(device: number | string): DeviceProfile {
  return typeof device === 'number' ? deviceProfile(device) : deviceProfileBySlug(device);
}

function lookup(profile: DeviceProfile, operationId: string | number): AvailabilityEntry | undefined {
  // A device-qualified key must never be answered by another device's table.
  if (typeof operationId === 'string') assertScopeMatchesProfile(profile, operationId);
  return profile.availability[normalizeOperationId(operationId)];
}

/**
 * Structured availability for one operation.
 *
 * A key the registry did not assess is `{ state: 'unknown', assessed: false }`
 * — never `confirmed-unsupported`. Only an explicit, build-scoped basis can
 * produce `confirmed-unsupported` (W-CORE C10).
 */
export function describeAvailability(
  device: number | string,
  operationId: string | number,
): AvailabilityResult {
  const profile = resolveProfile(device);
  const entry = lookup(profile, operationId);
  if (entry === undefined) {
    return {
      state: 'unknown',
      assessed: false,
      basis: 'operation not assessed in this registry — unknown is not unsupported',
    };
  }
  return {
    state: entry.state,
    assessed: true,
    evidence: entry.e,
    ...(entry.unsupportedBasis !== undefined ? { basis: entry.unsupportedBasis } : {}),
  };
}

/** Availability state for one operation (five-state). */
export function availabilityOf(device: number | string, operationId: string | number): Availability {
  return describeAvailability(device, operationId).state;
}

/** True ONLY for an explicit `confirmed-unsupported` record. */
export function isConfirmedUnsupported(device: number | string, operationId: string | number): boolean {
  return availabilityOf(device, operationId) === 'confirmed-unsupported';
}

/**
 * True for `unknown` AND `discovery-blocked`. Callers that need to treat an
 * unproven operation conservatively must use this — it is deliberately NOT the
 * same question as `isConfirmedUnsupported`.
 */
export function isUnproven(device: number | string, operationId: string | number): boolean {
  const state = availabilityOf(device, operationId);
  return state === 'unknown' || state === 'discovery-blocked';
}

/**
 * The only permitted way to turn an availability state into an "unsupported"
 * classification. Anything unproven is `unclassified`.
 */
export function classifyUnavailable(
  device: number | string,
  operationId: string | number,
): 'unsupported' | 'unclassified' | 'not-applicable' {
  const state = availabilityOf(device, operationId);
  if (state === 'confirmed-unsupported') return 'unsupported';
  if (state === 'not-applicable') return 'not-applicable';
  return 'unclassified';
}
