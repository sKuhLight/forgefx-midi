/**
 * C8 — NAMESPACE-QUALIFIED COMMAND KEYS: the COLLISION FIXTURE.
 *
 * Pins the campaign's central keying claim (DEHARDCODE §9; ARCHITECTURE §7):
 *
 *   1. the 13 documented namespace collisions (SPEC §namespaceCollisions) each
 *      resolve to DISTINCT keys and DISTINCT gen-3 command contracts — no two
 *      namespaces can share a key again;
 *   2. the 9 same-func / different-device semantics cases (ARCHITECTURE §7.2)
 *      each keep their per-device meaning AND the capability registry's
 *      availability state — a "helpful" unification fails loudly;
 *   3. the command tables that used to be keyed by a bare number
 *      (`GEN3_RESPONSE_LENGTHS`, the telemetry lookup, the gate lookup) are
 *      keyed by the namespace-qualified key;
 *   4. there is no bare-number entry point left (`gen3Command(0x19)` throws);
 *   5. a static grep gate keeps a new `Record<number, …>` command table out.
 *
 * Evidence: `gen3-protocol-spec.json` §namespaceCollisions (13 entries);
 * `multidevice/core/ARCHITECTURE.md` §7.1/§7.2; `DEHARDCODE-REQUIREMENTS.md` §9.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEVICE_DIVERGENCE_FIXTURE,
  NAMESPACE_COLLISION_FIXTURE,
  canonicalOperationKey,
  canonicalToRegistryKey,
  describeAvailability,
  isCanonicalOperationKey,
  normalizeOperationId,
  operationKey,
  toCanonicalOperationKey,
} from '../../../src/core/protocol/registry/index.js';
import type { DeviceSlug } from '../../../src/core/protocol/registry/index.js';
import {
  GEN3_COMMAND_REGISTRY,
  GEN3_FAMILY_DEVICES,
  gen3Command,
  gen3CommandKey,
} from '../../../src/gen3/common/operationRegistry.js';
import { GEN3_TELEMETRY_OPS, gen3GatedSubOp, gen3TelemetryOp } from '../../../src/gen3/common/telemetry.js';
import { GEN3_RESPONSE_LENGTHS, gen3ResponseLength } from '../../../src/devices/gen3/simResponders.js';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'src');

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function expectThrow(name: string, fn: () => unknown, match?: RegExp): Error {
  try {
    fn();
  } catch (err) {
    if (match !== undefined && !match.test((err as Error).message)) {
      throw new Error(`${name}: message ${JSON.stringify((err as Error).message)} does not match ${match}`);
    }
    return err as Error;
  }
  throw new Error(`${name} did not throw`);
}

/** The key a collision/fixture member resolves to. */
function memberKey(member: { namespace: string; func: number; sub?: number }): string {
  return canonicalOperationKey(
    member.namespace as Parameters<typeof canonicalOperationKey>[0],
    member.func,
    member.sub,
  );
}

const cases: Array<() => void> = [];

// 1 ── the 13 namespace collisions: distinct keys, distinct contracts.
cases.push(() => {
  assert(NAMESPACE_COLLISION_FIXTURE.length === 13, `the fixture has ${NAMESPACE_COLLISION_FIXTURE.length} entries, not 13`);
  let memberCount = 0;
  for (const collision of NAMESPACE_COLLISION_FIXTURE) {
    assert(collision.members.length >= 2, `${collision.number}: fewer than two namespaces`);
    const keys = collision.members.map(memberKey);
    const unique = new Set(keys);
    assert(unique.size === keys.length, `${collision.number}: key collision inside the fixture: ${keys.join(', ')}`);

    for (let i = 0; i < collision.members.length; i++) {
      const member = collision.members[i];
      const key = keys[i];
      memberCount += 1;
      const contract = gen3Command(key);
      assert(contract !== undefined, `${collision.number}: no command contract for ${key}`);
      assert(contract!.id === key, `${collision.number}: ${key} resolved to ${contract!.id}`);
      assert(contract!.namespace === member.namespace, `${collision.number}: ${key} namespace`);
      assert(contract!.func === member.func, `${collision.number}: ${key} func`);
      assert(contract!.sub === member.sub, `${collision.number}: ${key} sub`);
      // The contract's title is its own namespace's meaning — never a sibling's.
      assert(contract!.title.length > 0, `${collision.number}: ${key} has no title`);
    }

    // A different namespace means a different PLANE for every current member:
    // positional collisions are not "the same operation with another label".
    for (let i = 0; i < collision.members.length; i++) {
      for (let j = i + 1; j < collision.members.length; j++) {
        const a = collision.members[i];
        const b = collision.members[j];
        if (a.namespace === b.namespace) continue;
        const ca = gen3Command(keys[i])!;
        const cb = gen3Command(keys[j])!;
        assert(
          ca.plane !== cb.plane,
          `${collision.number}: ${keys[i]} (${ca.plane}) and ${keys[j]} (${cb.plane}) share a plane`,
        );
      }
    }
  }
  assert(memberCount >= 32, `only ${memberCount} collision members enumerated`);
});

// 2 ── the 9 same-func / different-device semantics cases.
cases.push(() => {
  assert(DEVICE_DIVERGENCE_FIXTURE.length === 9, `the divergence fixture has ${DEVICE_DIVERGENCE_FIXTURE.length} cases, not 9`);
  const seen = new Set<string>();
  for (const divergence of DEVICE_DIVERGENCE_FIXTURE) {
    assert(!seen.has(divergence.id), `duplicate divergence id ${divergence.id}`);
    seen.add(divergence.id);
    assert(divergence.devices.length >= 2, `${divergence.id}: fewer than two devices`);

    const semantics = new Set(divergence.devices.map((d) => d.semantic));
    assert(semantics.size >= 2, `${divergence.id}: every device would read the same thing`);

    for (const entry of divergence.devices) {
      const state = describeAvailability(entry.device as DeviceSlug, divergence.registryKey);
      assert(
        state.state === entry.availability,
        `${divergence.id} / ${entry.device}: registry says ${state.state}, fixture expects ${entry.availability}`,
      );
    }

    // The case itself resolves to a gen-3 command contract under a qualified key.
    const key = toCanonicalOperationKey(divergence.registryKey);
    const contract = gen3Command(key);
    assert(contract !== undefined, `${divergence.id}: no contract for ${key}`);
    assert(contract!.namespace === divergence.namespace, `${divergence.id}: namespace drift`);
    assert(contract!.func === divergence.func, `${divergence.id}: func drift`);
    assert(contract!.sub === divergence.sub, `${divergence.id}: sub drift`);
  }

  // The campaign's load-bearing VP4 claim: 0x5D/0x5E/0x5F are ABSENT there.
  for (const func of [0x5d, 0x5e, 0x5f]) {
    assert(
      describeAvailability('vp4', canonicalOperationKey('external_top', func)).state === 'confirmed-unsupported',
      `VP4 0x${func.toString(16)} must stay confirmed-unsupported`,
    );
  }
  // ... and AM4's 0x5D is live, so a family-wide boolean would be wrong.
  assert(
    describeAvailability('am4', canonicalOperationKey('external_top', 0x5d)).state === 'supported',
    'AM4 0x5D must stay supported',
  );
});

// 3 ── operationKey: the package-14 placeholders that MERGED namespaces are fixed.
cases.push(() => {
  const top19 = operationKey('external_top', 0x19);
  const mon23 = operationKey('monitor_addr', 0x23);
  assert(top19 === 'func:0x19', `top-level key ${top19}`);
  assert(mon23 === 'mon:0x23', `monitor key ${mon23}`);
  assert(top19 !== mon23, 'top-level 0x19 and monitor 0x23 share a key');
  // The old bug: monitor_addr 0x19 returned `func:0x19`, the top-level key.
  assert(operationKey('monitor_addr', 0x19) !== operationKey('external_top', 0x19), 'monitor 0x19 still merges with top 0x19');

  assert(operationKey('internal_ipc', 0x10) === 'ipc:0x10', 'IPC key must be explicit');
  assert(operationKey('internal_ipc', 0x10) !== operationKey('external_top', 0x10), 'IPC 0x10 still merges with top 0x10');
  assert(operationKey('pseudo_block', 0xce) === 'pseudo:0xCE', 'pseudo-block key');
  assert(operationKey('firmware_container', 0x1c) === 'container:0x1C', 'container key');
  assert(operationKey('transfer', 0x5d) === 'xfer:0x5D', 'transfer key');
  assert(operationKey('event', 0x1b) === 'event:0x1B', 'event key');
  assert(operationKey('editor_cab_path', 0x9f) === 'editor:0x9F', 'editor key');
  assert(operationKey('parameter_plane', 0x01, undefined, 'am4') === 'param:am4', 'AM4 plane key');
  assert(operationKey('func1_sub', 0x01, 0x2e) === 'func:0x01/sub:0x2E', 'the availability vocabulary is unchanged');

  expectThrow('func1_sub without a sub', () => operationKey('func1_sub', 0x01), /requires a sub-op/);
});

// 4 ── canonical bridging + no bare-number identity.
cases.push(() => {
  assert(normalizeOperationId('top:0x5D') === 'func:0x5D', 'canonical top bridges to the availability vocabulary');
  assert(normalizeOperationId('sub:0x01/0x2E') === 'func:0x01/sub:0x2E', 'canonical sub bridges');
  assert(normalizeOperationId('fm3|sub:0x01/0x2E') === 'func:0x01/sub:0x2E', 'device scope bridges');
  assert(normalizeOperationId('mon:0x23') === 'mon:0x23', 'a monitor address stays itself (no availability entry)');
  assert(canonicalToRegistryKey('top:0x5D') === 'func:0x5D', 'canonicalToRegistryKey top');
  assert(canonicalToRegistryKey('mon:0x23') === undefined, 'a monitor address is not a registry availability key');

  assert(describeAvailability('fm3', 'sub:0x01/0x2E').state === 'supported', 'canonical key availability lookup');
  assert(describeAvailability('fm3', 'mon:0x23').state === 'unknown', 'an unassessed namespace is unknown, never unsupported');
  assert(describeAvailability('fm3', 'mon:0x23').assessed === false, 'an unassessed namespace must report assessed=false');

  assert(isCanonicalOperationKey('top:0x19') && isCanonicalOperationKey('sub:0x01/0x9F'), 'canonical predicate');
  assert(!isCanonicalOperationKey('func:0x19') && !isCanonicalOperationKey('0x19'), 'flat/bare forms are not canonical');

  const err = expectThrow('gen3Command(number)', () => gen3Command(0x19), /bare numeric id/);
  assert(/13 documented namespace collisions/.test(err.message), 'the refusal cites the collision count');
  expectThrow('toCanonicalOperationKey(number)', () => toCanonicalOperationKey(0x19), /not an operation identity/);
});

// 5 ── the command registry: unique keys, no aggregate boolean, plane identities.
cases.push(() => {
  const ids = GEN3_COMMAND_REGISTRY.map((c) => c.id);
  assert(new Set(ids).size === ids.length, 'the command registry has a duplicate key');
  for (const contract of GEN3_COMMAND_REGISTRY) {
    assert(isCanonicalOperationKey(contract.id), `${contract.id} is not a canonical key`);
    assert(contract.title.length > 0, `${contract.id} has no title`);
    assert(contract.src.length > 0, `${contract.id} has no citation`);
    assert(contract.plane.length > 0, `${contract.id} has no plane`);
    for (const device of contract.unknownOn) {
      assert(!contract.evidencedOn.includes(device), `${contract.id}: ${device} is both evidenced and unknown`);
    }
  }

  const am4Plane = gen3Command(gen3CommandKey('parameter_plane', 0x01, undefined));
  // `parameter_plane` without a device is `param:*`; the device-scoped entries are
  // the identities. Look them up explicitly.
  assert(am4Plane === undefined, 'a device-less parameter-plane key must not resolve');
  const am4 = gen3Command('param:am4');
  assert(am4 !== undefined && am4.plane === 'am4-action-header', 'AM4 plane contract');
  const vp4 = gen3Command('param:vp4');
  assert(vp4 !== undefined && vp4.plane === 'vp4-length-header', 'VP4 plane contract');
  const fm3 = gen3Command('param:fm3');
  assert(fm3 !== undefined && fm3.plane === 'gen3-subop', 'FM3 plane contract');

  assert(gen3Command('pseudo:0xCE')?.plane === 'pseudo-block', 'pseudo-block contract');
  assert(gen3Command('editor:0x9F')?.plane === 'editor-cab-path', 'editor contract');
  assert(gen3Command('event:0x1B')?.plane === 'event', 'event contract');
  assert(gen3Command('ipc:0x20')?.plane === 'internal-ipc', 'IPC contract');
  assert(gen3Command('func:0x01/sub:0x2E')?.id === 'sub:0x01/0x2E', 'flat registry key accepted as an alias');

  assert(GEN3_FAMILY_DEVICES.includes('axe-fx-iii') && !GEN3_FAMILY_DEVICES.includes('am4'), 'the gen-3 fn-1 family must exclude AM4');
});

// 6 ── the migrated command tables: qualified keys only.
cases.push(() => {
  for (const key of Object.keys(GEN3_RESPONSE_LENGTHS)) {
    assert(isCanonicalOperationKey(key), `response-length key ${key} is not qualified`);
    assert(key.startsWith('sub:0x01/'), `response-length key ${key} is not the fn-1 sub plane`);
  }
  assert(gen3ResponseLength(0x2e) === 755, '0x2E response length');
  assert(gen3ResponseLength(0x19) === 23, 'fn-1 sub 0x19 response length');
  assert(gen3ResponseLength(0x7f) === undefined, 'an unlisted sub has no length gate');
  // The bare-number access is gone: `GEN3_RESPONSE_LENGTHS[0x2e]` must be undefined.
  assert((GEN3_RESPONSE_LENGTHS as unknown as Record<number, number | undefined>)[0x2e] === undefined, 'a bare numeric key still resolves');

  for (const op of GEN3_TELEMETRY_OPS) {
    assert(op.id.startsWith('func:0x01/sub:'), `${op.id} is not in the fn-1 sub plane`);
  }
  assert(gen3TelemetryOp(0x20)?.subOp === 0x20, 'telemetry 0x20 lookup');
  assert(gen3TelemetryOp(0x19) === undefined, 'the telemetry table must not answer fn-1 sub 0x19');
  assert(gen3GatedSubOp(0xa0) !== undefined, 'gate lookup still works');

  // Static gate: a command table keyed `Record<number, …>` or a bare `[0x19]:`
  // object key must not appear in the migrated modules.
  const files = [
    'gen3/common/telemetry.ts',
    'devices/gen3/simResponders.ts',
    'gen3/common/operationRegistry.ts',
  ];
  for (const rel of files) {
    const text = readFileSync(join(SRC, rel), 'utf8');
    assert(!/Record<number\s*,\s*number>/.test(text), `${rel} carries a bare-number command table`);
    assert(!/\[\s*0x(?:19|1c|1f|9f)\s*\]\s*:/.test(text), `${rel} has a bare numeric operation key`);
  }
});

export const OPERATION_KEYS_CASE_COUNT = cases.length;

export function runOperationKeysTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(`gen3/common command keys case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  });
}
