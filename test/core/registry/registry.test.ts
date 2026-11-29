/**
 * Capability-registry API + acceptance test (W-CORE C1).
 *
 * Pins the acceptance list from `DEHARDCODE-REQUIREMENTS.md` §2 and the
 * unknown-vs-unsupported rule from §11 (C10), plus a conformance check that the
 * typed profile and the shipped device descriptor agree on topology/limits.
 */
import {
  DEVICE_PROFILES,
  DEVICE_SLUGS,
  SUPPORTED_MODEL_BYTES,
  OperationKeyDeviceScopeError,
  UnsupportedModelError,
  availabilityOf,
  classifyUnavailable,
  describeAvailability,
  deviceOperationKey,
  deviceProfile,
  deviceProfileBySlug,
  isConfirmedUnsupported,
  isUnproven,
  normalizeOperationId,
  operationKey,
} from '../../../src/core/protocol/registry/index.js';
import type { GridTopology, LinearTopology } from '../../../src/core/protocol/registry/index.js';
import {
  AXEFX3_DESCRIPTOR,
  FM3_DESCRIPTOR,
  FM9_DESCRIPTOR,
  VP4_DESCRIPTOR,
} from '../../../src/devices/gen3/index.js';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: ${a} !== expected ${e}`);
}

const cases: Array<() => void> = [];

// ── C1 acceptance ────────────────────────────────────────────────────────────

cases.push(() => {
  eq((deviceProfile(0x10).topology as GridTopology).rows, 6, 'III topology rows');
  eq((deviceProfile(0x11).topology as GridTopology).rows, 4, 'FM3 topology rows');
  eq((deviceProfile(0x12).topology as GridTopology).rows, 6, 'FM9 topology rows');
});

cases.push(() => {
  const vp4 = deviceProfile(0x14);
  eq(vp4.topology.kind, 'linear', 'VP4 topology kind');
  assert(!('rows' in vp4.topology), 'VP4 topology must not expose rows');
  assert(!('cols' in vp4.topology), 'VP4 topology must not expose cols');
  eq((vp4.topology as LinearTopology).slots, 4, 'VP4 slots');
  const am4 = deviceProfile(0x15);
  eq(am4.topology.kind, 'linear', 'AM4 topology kind');
  assert(!('rows' in am4.topology), 'AM4 topology must not expose rows');
});

cases.push(() => {
  eq(deviceProfile(0x15).parameterPlane.kind, 'am4-action-header', 'AM4 parameter plane');
  eq(deviceProfile(0x14).parameterPlane.kind, 'vp4-length-header', 'VP4 parameter plane');
  eq(deviceProfile(0x10).parameterPlane.kind, 'gen3-subop', 'III parameter plane');
});

cases.push(() => {
  for (const bad of [0x13, 0x00, 0x7f, 0x99]) {
    let err: unknown;
    try { deviceProfile(bad); } catch (e) { err = e; }
    assert(err instanceof UnsupportedModelError, `model 0x${bad.toString(16)} must throw UnsupportedModelError`);
    const msg = (err as Error).message;
    for (const byte of ['0x10', '0x11', '0x12', '0x14', '0x15']) {
      assert(msg.includes(byte), `error for 0x${bad.toString(16)} must list ${byte}: ${msg}`);
    }
  }
  eq(SUPPORTED_MODEL_BYTES, [0x10, 0x11, 0x12, 0x14, 0x15], 'supported model bytes');
});

cases.push(() => {
  // Frozen, all the way down.
  for (const slug of DEVICE_SLUGS) {
    const p = DEVICE_PROFILES[slug];
    assert(Object.isFrozen(p), `${slug} profile is frozen`);
    assert(Object.isFrozen(p.topology), `${slug} topology is frozen`);
    assert(Object.isFrozen(p.transport), `${slug} transport is frozen`);
    assert(Object.isFrozen(p.availability), `${slug} availability is frozen`);
  }
  let mutated = false;
  try {
    (deviceProfile(0x14) as unknown as { displayName: string }).displayName = 'nope';
  } catch { mutated = true; }
  assert(mutated || deviceProfile(0x14).displayName === 'Fractal VP4', 'profile cannot be mutated');
});

cases.push(() => {
  // Every fact leaf carries e + pv + src (schema fact shape).
  let facts = 0;
  const walk = (node: unknown, path: string): void => {
    if (node === null || typeof node !== 'object') return;
    const rec = node as Record<string, unknown>;
    if ('v' in rec) {
      facts += 1;
      for (const key of ['e', 'pv', 'src']) {
        assert(key in rec, `${path}: fact is missing "${key}"`);
      }
      assert(typeof rec.src === 'string' && rec.src.length > 0, `${path}: fact has an empty src`);
    }
    for (const [k, v] of Object.entries(rec)) walk(v, `${path}.${k}`);
  };
  for (const slug of DEVICE_SLUGS) walk(DEVICE_PROFILES[slug], slug);
  assert(facts >= 40, `expected a substantial fact set, got ${facts}`);
});

cases.push(() => {
  // No catalogue data is inlined into a profile (C1 rule).
  for (const slug of DEVICE_SLUGS) {
    const ref = DEVICE_PROFILES[slug].catalogue.ref;
    assert(ref.length > 0, `${slug}: catalogue ref`);
    assert(!('params_by_family' in DEVICE_PROFILES[slug]), `${slug}: profile must not inline the catalogue`);
  }
});

// ── C10: unknown ≠ confirmed-unsupported ─────────────────────────────────────

cases.push(() => {
  eq(availabilityOf('vp4', '0x5D'), 'confirmed-unsupported', 'VP4 0x5D');
  eq(availabilityOf('axe-fx-iii', '0x1C'), 'unknown', 'III 0x1C');
  eq(availabilityOf(0x10, 0x77), 'unknown', 'unassessed operation');
  const d = describeAvailability(0x10, 0x77);
  eq(d.assessed, false, 'unassessed operation is not assessed');
  assert(!isConfirmedUnsupported('axe-fx-iii', '0x1C'), 'unknown is not confirmed-unsupported');
  assert(isUnproven('axe-fx-iii', '0x1C'), 'unknown is unproven');
});

cases.push(() => {
  assert(isConfirmedUnsupported('vp4', '0x5D'), 'VP4 0x5D is confirmed-unsupported');
  const entry = describeAvailability('vp4', '0x5D');
  assert(entry.basis !== undefined && entry.basis.length > 0, 'confirmed-unsupported needs a build-scoped basis');
  assert(/fw 4|VP4/.test(entry.basis!), `basis names the artifact: ${entry.basis}`);
});

cases.push(() => {
  // Every confirmed-unsupported record carries a basis; no unknown does.
  for (const slug of DEVICE_SLUGS) {
    for (const [op, entry] of Object.entries(DEVICE_PROFILES[slug].availability)) {
      if (entry.state === 'confirmed-unsupported') {
        assert((entry.unsupportedBasis ?? '').length > 0, `${slug} ${op}: confirmed-unsupported without basis`);
      } else {
        assert(entry.unsupportedBasis === undefined, `${slug} ${op}: basis only belongs to confirmed-unsupported`);
      }
    }
  }
});

cases.push(() => {
  // VP4 cab/IR is OPEN (unknown), never asserted absent; amp absence is a fact.
  const vp4 = deviceProfile(0x14);
  const cab = vp4.unknowns.find((u) => /cab\/IR/i.test(u.what));
  assert(cab !== undefined, 'VP4 cab/IR must be an explicit unknown');
  eq(cab!.state, 'unknown', 'VP4 cab/IR state');
  assert(/IR 1:/.test(cab!.what), 'VP4 cab/IR unknown cites the firmware IR strings');
});

// ── operation keys / lookups ─────────────────────────────────────────────────

cases.push(() => {
  eq(operationKey('external_top', 0x5d), 'func:0x5D', 'func-only key');
  eq(operationKey('func1_sub', 0x01, 0x2e), 'func:0x01/sub:0x2E', 'sub-op key');
  let threw = false;
  try { operationKey('func1_sub', 0x01); } catch { threw = true; }
  assert(threw, 'func1_sub without a sub must throw');
  eq(normalizeOperationId('0x5d'), 'func:0x5D', 'normalize bare func');
  eq(normalizeOperationId('func:0x01/sub:0x2e'), 'func:0x01/sub:0x2E', 'normalize sub key');
  eq(normalizeOperationId(1), 'func:0x01', 'normalize numeric func');
});

// ── PACKAGE 28 (finding #5): the func-1 sub-op is a 14-bit field ─────────────
//
// The sub-op occupies the 14-bit field at bytes 6-7: logical 0x9B travels as
// `1B 01`, so 0x81/0x9B/0x9F/0xA0 are ordinary values. The old `> 0x7f` guard
// rejected every real sub-op above 0x7F even though `operationKeys.ts` and the
// availability tables already carried them.

/** Assert `fn` throws and the error message matches `pattern`. */
function throwsWith(fn: () => unknown, pattern: RegExp, what: string): void {
  try {
    fn();
  } catch (err) {
    const msg = (err as Error).message;
    if (!pattern.test(msg)) throw new Error(`${what}: threw the wrong error: ${msg}`);
    return;
  }
  throw new Error(`${what}: did not throw`);
}

cases.push(() => {
  for (const sub of [0x81, 0x9b, 0x9f, 0xa0]) {
    const hex = sub.toString(16).toUpperCase();
    eq(operationKey('func1_sub', 0x01, sub), `func:0x01/sub:0x${hex}`, `sub 0x${hex}: the availability-vocabulary key`);
    eq(normalizeOperationId(`func:0x01/sub:0x${hex}`), `func:0x01/sub:0x${hex}`, `sub 0x${hex}: flat round-trip`);
    eq(normalizeOperationId(`0x01/sub:0x${hex}`), `func:0x01/sub:0x${hex}`, `sub 0x${hex}: legacy round-trip`);
    eq(normalizeOperationId(`sub:0x01/0x${hex}`), `func:0x01/sub:0x${hex}`, `sub 0x${hex}: canonical round-trip`);
  }
  // The widened key addresses the SAME registry entry as the hand-written id.
  eq(availabilityOf('fm3', operationKey('func1_sub', 0x01, 0x9b)), 'supported', '0x9B key resolves the FM3 CPU-mute poll');
  eq(
    availabilityOf('fm3', operationKey('func1_sub', 0x01, 0x9f)),
    availabilityOf('fm3', 'func:0x01/sub:0x9F'),
    '0x9F key and flat id resolve identically',
  );
});

cases.push(() => {
  // Exact wire bounds: last valid / first invalid, for both fields.
  eq(operationKey('external_top', 0x7f), 'func:0x7F', '0x7F is the last valid top-level func (7-bit frame byte)');
  throwsWith(() => operationKey('external_top', 0x80), /7-bit/, '0x80 is the first invalid top-level func');
  throwsWith(() => operationKey('external_top', -1), /7-bit/, 'a negative func is invalid');
  throwsWith(() => operationKey('external_top', 1.5), /7-bit/, 'a fractional func is invalid');

  eq(operationKey('func1_sub', 0x01, 0x3fff), 'func:0x01/sub:0x3FFF', '0x3FFF is the last valid 14-bit sub-op');
  throwsWith(() => operationKey('func1_sub', 0x01, 0x4000), /14-bit/, '0x4000 is the first invalid 14-bit sub-op');
  throwsWith(() => operationKey('func1_sub', 0x01, 1.5), /14-bit/, 'a fractional sub-op is invalid');
  // The func byte is still the 7-bit frame byte inside a sub key.
  throwsWith(() => operationKey('func1_sub', 0x80, 0x01), /7-bit/, 'func 0x80 is invalid even with a sub-op');

  // normalizeOperationId refuses an over-wide sub instead of minting a dead key.
  throwsWith(() => normalizeOperationId('func:0x01/sub:0x4000'), /14-bit/, 'normalize rejects sub 0x4000');
  throwsWith(() => normalizeOperationId('0x01/sub:0x4000'), /14-bit/, 'normalize rejects legacy sub 0x4000');
});

// ── PACKAGE 28 (finding #6): device scope is a promise, not a decoration ────
//
// `fm3|sub:0x01/0x9B` means the FM3's operation. Before this guard the prefix
// was stripped before the availability lookup, so the same key queried against
// the FM9 profile returned the FM3 assessment ("supported") for an FM9 op the
// registry marks blocked/unknown — a silent cross-profile answer.
cases.push(() => {
  const fm3Key = deviceOperationKey('fm3', 'func1_sub', 0x01, 0x9b);
  eq(fm3Key, 'fm3|sub:0x01/0x9B', 'device-scoped canonical key');

  // Same id, two devices: each resolves to its own assessment, never the other's.
  eq(availabilityOf('fm3', 'func:0x01/sub:0x9B'), 'supported', 'FM3 0x9B is supported');
  eq(availabilityOf('fm9', 'func:0x01/sub:0x9B'), 'unknown', 'FM9 0x9B is a blocked unknown');
  eq(availabilityOf('fm3', fm3Key), 'supported', 'the FM3-scoped key resolves on FM3');
  eq(availabilityOf('fm9', deviceOperationKey('fm9', 'func1_sub', 0x01, 0x9b)), 'unknown', 'the FM9-scoped key resolves on FM9');

  let mismatch: unknown;
  try { describeAvailability('fm9', fm3Key); } catch (err) { mismatch = err; }
  assert(mismatch instanceof OperationKeyDeviceScopeError, 'an FM3-scoped key must not resolve against the FM9 profile');
  eq((mismatch as OperationKeyDeviceScopeError).scope, 'fm3', 'the error names the key scope');
  eq((mismatch as OperationKeyDeviceScopeError).profileSlug, 'fm9', 'the error names the queried profile');

  // Model-byte scoping is the same promise.
  eq(availabilityOf(0x11, '0x11|sub:0x01/0x9B'), 'supported', '0x11 scope resolves on model 0x11 (FM3)');
  let modelMismatch: unknown;
  try { availabilityOf(0x12, '0x11|sub:0x01/0x9B'); } catch (err) { modelMismatch = err; }
  assert(modelMismatch instanceof OperationKeyDeviceScopeError, 'a 0x11-scoped key must not resolve against model 0x12');

  // The top-level divergence case: AM4 0x5D is live, VP4 0x5D is confirmed-absent.
  eq(availabilityOf('am4', deviceOperationKey('am4', 'external_top', 0x5d)), 'supported', 'AM4 0x5D supported');
  eq(availabilityOf('vp4', deviceOperationKey('vp4', 'external_top', 0x5d)), 'confirmed-unsupported', 'VP4 0x5D absent');
  let crossDevice: unknown;
  try { availabilityOf('vp4', deviceOperationKey('am4', 'external_top', 0x5d)); } catch (err) { crossDevice = err; }
  assert(crossDevice instanceof OperationKeyDeviceScopeError, 'an AM4-scoped key must not resolve against the VP4 profile');
});

cases.push(() => {
  eq(deviceProfileBySlug('vp4').modelByte.v, 0x14, 'slug lookup');
  let threw = false;
  try { deviceProfileBySlug('fm8'); } catch { threw = true; }
  assert(threw, 'unknown slug must throw');
});

// ── registry ↔ descriptor conformance ───────────────────────────────────────

cases.push(() => {
  const pairs = [
    [AXEFX3_DESCRIPTOR, 0x10],
    [FM3_DESCRIPTOR, 0x11],
    [FM9_DESCRIPTOR, 0x12],
    [VP4_DESCRIPTOR, 0x14],
  ] as const;
  for (const [descriptor, model] of pairs) {
    const profile = deviceProfile(model);
    eq(descriptor.capabilities.slot_model, profile.topology.kind === 'grid' ? 'grid' : 'linear',
      `${profile.slug}: descriptor slot_model == profile topology`);
    eq(descriptor.capabilities.scene_count, profile.limits.scenes.v, `${profile.slug}: scene count`);
    if (profile.topology.kind === 'grid') {
      eq(descriptor.capabilities.grid, { rows: profile.topology.rows, cols: profile.topology.cols },
        `${profile.slug}: grid dimensions`);
    } else {
      eq(descriptor.capabilities.grid, undefined, `${profile.slug}: no grid dimensions`);
      eq(descriptor.capabilities.slot_count, profile.topology.slots, `${profile.slug}: serial slot count`);
    }
  }
});

// ── no FM3 leak into VP4 ─────────────────────────────────────────────────────

cases.push(() => {
  const vp4 = JSON.stringify(DEVICE_PROFILES.vp4);
  for (const literal of ['590', '496', '0x220', '24680', '4x12 grid', '1256']) {
    assert(!vp4.includes(literal), `VP4 profile must not inherit the FM3 literal ${literal}`);
  }
});

export function runRegistryTests(): void {
  for (const c of cases) c();
  console.log(`  core/registry: ${REGISTRY_CASE_COUNT} cases PASS`);
}

export const REGISTRY_CASE_COUNT = cases.length;
