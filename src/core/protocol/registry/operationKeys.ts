/**
 * Namespace-qualified operation keys (W-CORE C8).
 *
 * ## Why a number is not an identity
 *
 * The canonical spec's `namespaceCollisions` list (13 entries) and the divergence
 * table (ARCHITECTURE §7.2) make a bare numeric `func` provably ambiguous:
 *
 *   0x19  top-level CAB_IR_DUMP
 *   0x19  fn-1 sub monitor/telemetry (`func:0x01/sub:0x19`)
 *   0x23  tuner monitor ADDRESS carried inside sub 0x19
 *
 * All three are different operations. `0x1C`, `0x1F`, `0x1B`, `0x56`, `0x9F`,
 * `0x20/0x21`, `0x9A`, `0x5A-0x5C` and `0x67-0x69` have the same problem. A table
 * keyed `Record<number, …>` silently merges them; `assertNoNumericOperationKey`
 * exists so a suite can prove no new one is introduced.
 *
 * ## The key grammar
 *
 *   top:0x19                 external top-level `func` (frame byte 5)
 *   sub:0x01/0x19            func-1 sub-op (the 14-bit field at bytes 6-7)
 *   sub:0x01/0x9F            logical sub 0x9F, wire `1F 01`
 *   mon:0x23                 monitor / tuner address inside a sub-op frame
 *   ipc:0x20                 internal DSP-mailbox word (never a SysEx field)
 *   param:am4                a device's parameter plane (no numeric id)
 *   pseudo:0xCE              a pseudo-block / system-register id
 *   xfer:0x5D                a transfer-plane function
 *   container:0x1C           a firmware/image container function
 *   editor:0x9F              the editor's cab/IR record path (C-01 OPEN)
 *   event:0x1B               a UI control event emitted inside a reply
 *
 * An optional device scope produces `fm3|sub:0x01/0x19` — required whenever the
 * same number has different per-device semantics (the 9 divergence cases).
 *
 * ## Compatibility with the capability-registry vocabulary
 *
 * The shipped `DeviceProfile.availability` tables use the flat form
 * `func:0x5D` / `func:0x01/sub:0x2E` (the package-14 vocabulary consumed by
 * ForgeFX/AXIS). Those keys are already position-qualified and are NOT renamed
 * here; `canonicalToRegistryKey()` maps the canonical form onto them so a caller
 * can query availability with either spelling. `operationKey()` keeps that flat
 * form for `external_top`/`func1_sub` and returns the canonical form for the
 * namespaces that used to collide.
 */
import type { DeviceSlug, OperationKeyParts } from './types.js';

/** The positional namespace of an operation. */
export type OperationNamespace = OperationKeyParts['namespace'];

/** Wire-position prefix of each namespace. */
export const OPERATION_NAMESPACE_PREFIX: Readonly<Record<OperationNamespace, string>> = Object.freeze({
  external_top: 'top',
  func1_sub: 'sub',
  monitor_addr: 'mon',
  parameter_plane: 'param',
  pseudo_block: 'pseudo',
  internal_ipc: 'ipc',
  firmware_container: 'container',
  transfer: 'xfer',
  editor_cab_path: 'editor',
  event: 'event',
});

/** Every namespace, in the canonical order used by the fixtures. */
export const OPERATION_NAMESPACES: readonly OperationNamespace[] = Object.freeze(
  Object.keys(OPERATION_NAMESPACE_PREFIX) as OperationNamespace[],
);

const MAX_FUNC = 0x7f;
const MAX_SUB = 0x3fff;
const MAX_ADDRESS = 0x3fff;

/** Namespaces whose id is a 14-bit field rather than a 7-bit function byte. */
const WIDE_NAMESPACES: readonly OperationNamespace[] = Object.freeze([
  'monitor_addr',
  'internal_ipc',
  'pseudo_block',
  'editor_cab_path',
  'event',
]);

function hex(value: number): string {
  return `0x${(value >>> 0).toString(16).toUpperCase().padStart(2, '0')}`;
}

function assertField(value: number, max: number, what: string): void {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new Error(`operationKey: ${what} must be an integer 0..0x${max.toString(16)}: ${String(value)}`);
  }
}

function assertNamespace(namespace: string): asserts namespace is OperationNamespace {
  if (!(namespace in OPERATION_NAMESPACE_PREFIX)) {
    throw new Error(
      `operationKey: unknown namespace "${namespace}" — one of ${OPERATION_NAMESPACES.join(', ')}`,
    );
  }
}

/**
 * Build the canonical C8 operation key.
 *
 * `func1_sub` REQUIRES a sub-op: a func-only key for that namespace is the exact
 * ambiguity this module exists to prevent. `parameter_plane` has no numeric id;
 * pass the device slug (default `'*'`).
 */
export function canonicalOperationKey(
  namespace: OperationNamespace,
  func: number,
  sub?: number,
  device?: DeviceSlug | '*',
): string {
  assertNamespace(namespace);
  const prefix = OPERATION_NAMESPACE_PREFIX[namespace];

  if (namespace === 'parameter_plane') {
    assertField(func, MAX_FUNC, 'func');
    return `${prefix}:${device ?? '*'}`;
  }
  assertField(func, WIDE_NAMESPACES.includes(namespace) ? MAX_SUB : MAX_FUNC, 'func');
  let key: string;
  switch (namespace) {
    case 'func1_sub':
      if (sub === undefined) {
        throw new Error(
          'operationKey: func1_sub requires a sub-op — a func-only key cannot distinguish ' +
            'top-level 0x1C from func-1 sub 0x1C (C8/ARCHITECTURE §7.1)',
        );
      }
      assertField(sub, MAX_SUB, 'sub');
      key = `${prefix}:${hex(func)}/${hex(sub)}`;
      break;
    case 'monitor_addr':
      assertField(sub ?? func, MAX_ADDRESS, 'monitor address');
      key = `${prefix}:${hex(sub ?? func)}`;
      break;
    default:
      key = `${prefix}:${hex(func)}`;
      break;
  }
  return device === undefined ? key : `${device}|${key}`;
}

/** Device-scoped operation key (`fm3|sub:0x01/0x19`). */
export function deviceOperationKey(
  device: DeviceSlug | '*',
  namespace: OperationNamespace,
  func: number,
  sub?: number,
): string {
  return canonicalOperationKey(namespace, func, sub, device);
}

/** True for a syntactically canonical key (`[device|]prefix:0x…`). */
export function isCanonicalOperationKey(value: string): boolean {
  return /^(?:[a-z0-9-]+\|)?(?:top|sub|mon|param|pseudo|ipc|container|xfer|editor|event):(?:[a-z0-9*-]+|0x[0-9A-F]{2}(?:\/0x[0-9A-F]{1,4})?)$/.test(
    value,
  );
}

/**
 * Canonical → flat capability-registry availability key.
 *
 * Only the two namespaces the availability tables cover have a mapping; every
 * other namespace returns `undefined` (there is no entry, which is `unknown`,
 * never `confirmed-unsupported`).
 */
export function canonicalToRegistryKey(key: string): string | undefined {
  const scoped = /^(?:[a-z0-9-]+\|)?(.*)$/.exec(key);
  const bare = scoped?.[1] ?? key;
  const top = /^top:(0x[0-9a-f]{2})$/i.exec(bare);
  if (top !== null) return `func:0x${top[1].slice(2).toUpperCase()}`;
  const sub = /^sub:(0x[0-9a-f]{2})\/(0x[0-9a-f]{1,4})$/i.exec(bare);
  if (sub !== null) {
    const func = Number.parseInt(sub[1].slice(2), 16);
    const subOp = Number.parseInt(sub[2].slice(2), 16);
    return `func:${hex(func)}/sub:${hex(subOp)}`;
  }
  return undefined;
}

/**
 * Accept any operation reference and return the canonical key.
 *
 * - a canonical key passes through (device scope preserved);
 * - a flat registry key (`func:0x01/sub:0x2E`) is converted;
 * - a bare `0x5D` numeric reference is accepted ONLY as an external top-level
 *   function, because that is the one position a caller can name without more
 *   information;
 * - a NUMBER argument always throws: a number is not an operation identity.
 */
export function toCanonicalOperationKey(reference: string | number): string {
  if (typeof reference === 'number') {
    throw new Error(
      `operationKey: ${String(reference)} is a bare numeric id — a number is not an operation ` +
        'identity (C8: 13 documented namespace collisions). Use canonicalOperationKey(namespace, func, sub?) ' +
        'or a key such as "top:0x19" / "sub:0x01/0x19".',
    );
  }
  const raw = reference.trim();
  if (isCanonicalOperationKey(raw)) return raw;
  const bareHex = /^0x([0-9a-f]{1,2})$/i.exec(raw);
  if (bareHex !== null) {
    return canonicalOperationKey('external_top', Number.parseInt(bareHex[1], 16));
  }
  const subHex = /^0x([0-9a-f]{1,2})\/sub:(0x[0-9a-f]{1,2})$/i.exec(raw);
  if (subHex !== null) {
    return canonicalOperationKey(
      'func1_sub',
      Number.parseInt(subHex[1], 16),
      Number.parseInt(subHex[2].slice(2), 16),
    );
  }
  const flat = /^func:0x([0-9a-f]{2})(?:\/sub:0x([0-9a-f]{1,4}))?$/i.exec(raw);
  if (flat !== null) {
    const func = Number.parseInt(flat[1], 16);
    if (flat[2] === undefined) return canonicalOperationKey('external_top', func);
    return canonicalOperationKey('func1_sub', func, Number.parseInt(flat[2], 16));
  }
  if (raw === 'param:*') return 'param:*';
  if (raw === 'transfer:*') return 'xfer:*';
  throw new Error(
    `operationKey: unrecognised operation reference "${reference}" — use '0x5D', 'func:0x01/sub:0x2E', ` +
      "'top:0x5D' or 'sub:0x01/0x2E'",
  );
}

/** Throws when `value` is a numeric operation key (object-key form or argument). */
export function assertNoNumericOperationKey(value: unknown, what: string): void {
  if (typeof value === 'number') {
    throw new Error(`${what}: numeric operation key ${String(value)} is ambiguous (C8) — use an OperationKey`);
  }
}
